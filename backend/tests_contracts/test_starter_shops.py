"""The public grocer steps back once private grocers sell the food."""

import contextlib
import io
import math
from types import SimpleNamespace

import pytest

from config import CONFIG, clone_config, use_config
from payment_payroll import nobody_applies
from sim_setup import build_economy_from_setup
from starter_shops import PublicGrocer, cover_pay, note_food_sales, pay_the_going_wage, review_public_grocer
from tests_contracts.conftest import total_money, total_money_net_of_injections

LOOK = CONFIG.firms.public_grocer_look_weeks


# --- how many people it keeps ---------------------------------------------------

def _grocer(factory, staff=100, orders=0.0, state=True, first_week=False, **fields):
    shop = factory.firm(firm_id=1, category="Food", is_baseline=True, price=5.0)
    people = list(range(1, staff + 1))
    values = dict(employees=people, actual_wages={i: 20.0 for i in people}, wage_offer=20.0, units_per_worker=26.0,
                  capital_stock=10.0, production_capacity_units=100_000.0, baseline_production_quota=900.0,
                  inventory_units=0.0, cash_balance=1e6)
    for name, value in {**values, **fields}.items():
        setattr(shop, name, value)
    if state:
        shop.public_grocer = PublicGrocer(orders=[orders] * 4, town_sales=[] if first_week else [(0.0, orders)])
    return shop


def _staff_after(shop, households=1_000, in_warmup=False):
    plan = shop.plan_production_and_labor(100.0, in_warmup=in_warmup, total_households=households)
    return len(shop.employees) + plan["planned_hires_count"] - len(plan["planned_layoffs_ids"])


def test_staff_follow_orders_and_leave_a_quarter_a_week(factory):
    assert _staff_after(_grocer(factory, orders=4_000.0, first_week=True)) == 50
    left = _grocer(factory, state=False, baseline_food_post_warmup_transition_done=True)
    assert _staff_after(left) == 95  # five a week, whatever its orders were
    assert _staff_after(_grocer(factory, orders=10.0)) == 75
    busy = _grocer(factory, orders=900.0)
    assert _staff_after(busy) == max(75, busy._workers_for_sales(1.15 * 900.0))
    needed = busy._workers_for_sales(1.15 * 900.0)
    assert _staff_after(_grocer(factory, staff=needed, orders=900.0)) == needed


def test_a_glut_or_clearance_mode_does_not_change_the_count(factory):
    for fields in ({"inventory_units": 9_000.0}, {"burn_mode": True, "inventory_units": 9_000.0}):
        assert _staff_after(_grocer(factory, orders=10.0, **fields)) == 75


def test_warmup_staffing_is_unchanged(factory):
    assert _staff_after(_grocer(factory), in_warmup=True) == _staff_after(_grocer(factory, state=False), in_warmup=True)


@pytest.mark.parametrize("households, places", [(150, 2), (1_000, 5), (10_000, 50)])
def test_the_fallback_goes_straight_to_a_handful_of_people(factory, households, places):
    shop = _grocer(factory, staff=200, orders=2_000.0)
    shop.public_grocer.fallback = True
    assert _staff_after(shop, households) == places


def test_it_grows_back_faster_when_bigger_and_never_below_the_fallback(factory):
    def staffed(staff, orders):
        shop = _grocer(factory, staff=staff, orders=orders)
        shop.public_grocer.covered = True
        return _staff_after(shop)

    assert staffed(5, 3_000.0) == 10
    assert staffed(60, 3_000.0) == 75
    assert staffed(5, 0.0) == 5
    coming_back = _grocer(factory, staff=5, orders=3_000.0, first_week=True)  # the look at the trade starts over
    coming_back.public_grocer.covered = True
    assert _staff_after(coming_back) == 10


def test_only_the_fallback_refuses_to_sell_below_cost(factory):
    from starter_shops import charge_at_least_cost
    shop = _grocer(factory, staff=5)
    cost = 20.0 / shop._productivity_per_worker(5)
    plan = {"price_next": 0.5 * cost, "markup_next": 0.0}
    charge_at_least_cost(shop, plan)
    assert plan["price_next"] == 0.5 * cost
    shop.public_grocer.fallback = True
    charge_at_least_cost(shop, plan)
    assert plan["price_next"] == pytest.approx(cost)


# --- when it steps back and comes back ------------------------------------------

def _town_of_shops(factory, private_shops=1):
    public = _grocer(factory, staff=20, first_week=True)
    private = [factory.firm(firm_id=2 + i, category="Food", is_baseline=False, price=5.0) for i in range(private_shops)]
    for shop in private:
        shop.employees = [500 + shop.firm_id]
    government = factory.government()
    government.register_baseline_firm("Food", 1)
    people = [factory.household(household_id=i) for i in range(1, 41)]
    for person in people[:20]:
        person.employer_id, person.wage = 1, 20.0
    economy = factory.economy(households=people, firms=[public, *private], government=government)
    economy.payment_sequence, economy.in_warmup = "income_first", False
    return economy, public


def _weeks(economy, count, private, public):
    grocer = economy.firms[0].public_grocer
    for _ in range(count):
        note_food_sales(economy, {1: {"units_sold": public}, 2: {"units_sold": private}})
        review_public_grocer(economy)
    return grocer


def test_steps_back_after_eight_weeks_of_private_shops_selling_half(factory):
    economy, _ = _town_of_shops(factory)
    assert not _weeks(economy, LOOK - 1, 60.0, 40.0).covered
    grocer = _weeks(economy, 1, 60.0, 40.0)
    assert grocer.fallback and grocer.covered

    economy, _ = _town_of_shops(factory)
    grocer = _weeks(economy, 3 * LOOK, 45.0, 55.0)
    assert not grocer.fallback and grocer.covered

    economy, _ = _town_of_shops(factory)
    assert not _weeks(economy, 3 * LOOK, 0.0, 0.0).fallback  # nobody sold anything


def test_comes_back_when_private_shops_lose_the_trade_but_not_on_a_dip(factory):
    economy, _ = _town_of_shops(factory)
    grocer = _weeks(economy, LOOK, 90.0, 10.0)
    assert _weeks(economy, 2 * LOOK, 45.0, 55.0).fallback
    assert not _weeks(economy, LOOK, 30.0, 70.0).fallback
    assert grocer.covered  # town hall still stands behind it


def test_comes_back_at_once_when_the_last_private_shop_closes_and_stays_back(factory):
    economy, _ = _town_of_shops(factory)
    assert _weeks(economy, LOOK, 90.0, 10.0).fallback
    economy.firms.pop()
    for _ in range(LOOK + 2):
        assert not _weeks(economy, 1, 0.0, 10.0).fallback


def test_an_empty_private_shop_does_not_count_as_a_grocer(factory):
    economy, _ = _town_of_shops(factory)
    _weeks(economy, LOOK, 90.0, 10.0)
    economy.firms[1].employees, economy.firms[1].inventory_units = [], 0.0
    assert not _weeks(economy, 1, 0.0, 10.0).fallback


# --- who pays its staff ---------------------------------------------------------

def _payday(factory, cash=100.0, treasury=10_000.0, covered=True, owed_here=0.0, owed_gone=0.0):
    from payments import PaymentBook
    economy, shop = _town_of_shops(factory)
    shop.cash_balance, economy.government.cash_balance = cash, treasury
    shop.public_grocer.covered = covered
    for name in economy.payment_state["restrictions"]:
        economy.payment_state["restrictions"][name] = 0.0
    claims = economy.payment_state["wage_claims"]
    if owed_here:
        claims[(1, 1)] = owed_here
    if owed_gone:
        claims[(1, 30)] = owed_gone  # someone who has left
    economy.payment_book = PaymentBook(economy)
    wages = {person.household_id: person.wage if person.employer_id else 0.0 for person in economy.households}
    before = total_money(economy)
    cover_pay(economy, wages)
    economy.payment_book.settle_income(wages)
    assert total_money(economy) == pytest.approx(before)
    economy.payment_state["restrictions"]["withholding"] = 0.0
    paid = {person.household_id: economy.payment_book.paid_income[person.household_id]["gross"] for person in economy.households}
    return economy, shop, paid


def test_town_hall_pays_only_what_the_shop_cannot(factory):
    economy, shop, paid = _payday(factory)
    assert sum(paid.values()) == pytest.approx(400.0)
    assert economy.last_tick_gov_public_grocer_pay == pytest.approx(300.0)
    assert shop.cash_balance == pytest.approx(0.0) and not economy.payment_state["wage_claims"]
    assert _payday(factory, cash=900.0)[0].last_tick_gov_public_grocer_pay == 0.0


def test_back_pay_goes_to_people_still_working_there(factory):
    economy, _, paid = _payday(factory, owed_here=50.0, owed_gone=5_000.0)
    assert paid[1] == pytest.approx(70.0) and paid[30] == 0.0
    assert economy.last_tick_gov_public_grocer_pay == pytest.approx(350.0)
    assert economy.payment_state["wage_claims"] == {(1, 30): 5_000.0}
    economy, _, paid = _payday(factory, cash=430.0, owed_here=50.0, owed_gone=5_000.0)
    assert paid[1] == pytest.approx(70.0) and economy.last_tick_gov_public_grocer_pay == pytest.approx(20.0)


def test_an_empty_or_short_treasury_pays_no_more_than_it_has(factory):
    economy, _, paid = _payday(factory, treasury=0.0)
    assert economy.last_tick_gov_public_grocer_pay == 0.0 and sum(paid.values()) == pytest.approx(100.0)
    economy, _, paid = _payday(factory, treasury=120.0, owed_here=50.0)
    assert economy.last_tick_gov_public_grocer_pay == pytest.approx(120.0) and sum(paid.values()) == pytest.approx(220.0)


def test_nothing_is_paid_to_a_grocer_with_nobody_to_pay(factory):
    economy, shop = _town_of_shops(factory)
    shop.public_grocer.covered, shop.employees, shop.cash_balance = True, [], -100.0
    cover_pay(economy, {})
    assert economy.last_tick_gov_public_grocer_pay == 0.0 and shop.cash_balance == -100.0


def test_nothing_is_paid_before_the_first_look(factory):
    economy, _, paid = _payday(factory, covered=False)
    assert economy.last_tick_gov_public_grocer_pay == 0.0 and sum(paid.values()) == pytest.approx(100.0)


def test_people_apply_again_only_when_town_hall_can_pay_them(factory):
    from starter_shops import hire_within_means
    economy, shop = _town_of_shops(factory)
    shop.payment_wage_arrears, shop.cash_balance = 5_000.0, 0.0
    assert nobody_applies(economy, shop)
    shop.public_grocer.covered = True
    assert not nobody_applies(economy, shop)
    restrictions = economy.payment_state["restrictions"]
    for treasury, hires in ((1e6, 5), (0.0, 0)):
        economy.government.cash_balance = treasury + sum(restrictions.values())
        plan = {"planned_hires_count": 5, "planned_layoffs_ids": []}
        hire_within_means(economy, shop, plan)
        assert plan["planned_hires_count"] == shop.planned_hires_count == hires


def test_it_pays_the_going_wage_only_while_its_places_stay_empty(factory):
    economy, shop = _town_of_shops(factory, private_shops=3)
    for private, offer in zip(economy.firms[1:], (40.0, 45.0, 60.0)):
        private.wage_offer = offer
    def offers(planned, unfilled, now=20.0, covered=True):
        shop.planned_hires_count, shop.last_tick_unfilled_vacancies = planned, unfilled
        shop.wage_offer, shop.public_grocer.covered = now, covered
        plan = {"wage_offer_next": 20.0}
        pay_the_going_wage(economy, shop, plan)
        return plan["wage_offer_next"]
    assert offers(2, 2) == 45.0
    assert offers(2, 0, now=45.0) == 45.0  # some came, and it still looks for more
    assert offers(0, 0, now=45.0) == offers(2, 0) == 20.0
    assert offers(2, 2, covered=False) == 20.0


# --- a whole town -------------------------------------------------------------

def _town(weeks=45, seed=5, then=None):
    setup = SimpleNamespace(num_households=150, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence="income_first")
    with use_config(clone_config()), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, seed)
        for _ in range(weeks):
            economy.step()
        result = then(economy) if then else None
    return economy, result


def test_the_fallback_keeps_paid_staff_and_comes_back_when_private_shops_close():
    def close_every_private_grocer(economy):
        shop = next(firm for firm in economy.firms if firm.is_baseline and firm.good_category == "Food")
        assert shop.public_grocer.fallback
        places = max(2, math.ceil(150 / CONFIG.firms.public_grocer_households_per_place))
        assert len(shop.employees) <= places
        assert shop.employees or shop.planned_hires_count == places  # in a town with work for all, it may be looking for people
        assert not any(economy.payment_state["unpaid_streaks"].get(hid) for hid in shop.employees)
        economy._maybe_create_new_firms = lambda: None  # nobody steps in
        economy.queued_firms.clear()
        private = lambda: [firm for firm in economy.firms if firm.good_category == "Food" and not firm.is_baseline]
        for _ in range(15):  # one that can still borrow may last a few weeks
            if not private():
                break
            for firm in private():
                firm.zero_cash_streak, firm.cash_balance, firm.inventory_units = 10_000, 0.0, 0.0
            economy.step()
        assert not private()
        shop.inventory_units = 0.0  # no old stock to live off
        weeks, paid = [], 0.0
        money = total_money_net_of_injections(economy)
        for _ in range(30):
            economy.step()
            paid += economy.last_tick_gov_public_grocer_pay
            weeks.append((len(shop.employees), economy.last_tick_sales_units.get(shop.firm_id, 0.0), shop.public_grocer.fallback,
                          sum(bool(economy.payment_state["unpaid_streaks"].get(hid)) for hid in shop.employees)))
        assert paid > 0.0 and total_money_net_of_injections(economy) == pytest.approx(money, abs=0.01)
        return weeks

    _, weeks = _town(then=close_every_private_grocer)
    staff, sold, fallback, unpaid = zip(*weeks)
    assert not any(fallback) and not any(unpaid)
    assert min(staff) >= 2 and max(staff) > 6  # nobody is let go in the week it has to step in
    assert min(sold[1:]) > 0.0
    assert sum(sold[-8:]) / 8 > 0.8 * 150 * CONFIG.households.min_food_per_tick
