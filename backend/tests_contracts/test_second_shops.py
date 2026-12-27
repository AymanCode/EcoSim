"""Someone who already has a business opens another shop when they have the money and a reason."""

import contextlib
import io
from types import SimpleNamespace

import pytest

import founders
import second_shops
from agents import BankAgent
from config import CONFIG, clone_config, use_config
from economy import Economy
from frame_projection import build_firm_list
from owner_character import OwnerCharacter, draw_character, draw_person, give_character, left_last_week, price_for_goal
from owner_trade_lessons import learn_from_last_week
from payments import PaymentBook
from sim_setup import build_economy_from_setup
from tools.benchmarks.panel_money import total_money_net_of_injections

KEEN = OwnerCharacter(ambition=1.0, caution=0.5, patience=0.5, care=0.5)
STAKE = 10_000.0


@pytest.fixture
def settings():
    """Settings a test may change."""
    cfg = clone_config()
    cfg.payment_sequence = "income_first"
    with use_config(cfg):
        yield cfg


@pytest.fixture
def person(factory):
    """Someone with $30,000 who wants to keep $2,000 of it."""
    def build(household_id=1, **more):
        return factory.household(household_id=household_id, **{"cash_balance": 30_000.0, **more})
    return build


@pytest.fixture
def grocer(factory, settings):
    """A Food shop as big as it pays to be, with people turned away for weeks. It leaves its owner $300 a week."""
    def build(firm_id=8, owners=(1,), staff=20, category="Food", **more):
        owner = {"owner": KEEN, "owners": list(owners), "ceo_household_id": owners[0]} if owners else {"owner": KEEN}
        return factory.firm(**{
            "firm_id": firm_id, "category": category, "is_baseline": False, "price": 4.0, "wage_offer": 45.0,
            "employees": list(range(900, 900 + staff)), "lost_sales_streak": 10, "age_in_ticks": 200,
            "owner_margin": 0.15, "last_revenue": 2_000.0, "last_profit": 300.0, **owner, **more,
        })
    return build


@pytest.fixture
def town(factory, settings, grocer):
    """A town with every place for a business taken. Nobody waits at its hairdresser, so only food can be short.

    Household 99 has no money or business and could run a shop for someone else.
    """
    def build(people, shops, *, bank_cash=100_000.0, wanted=2_000.0, hairdresser=True):
        bank = BankAgent(cash_reserves=bank_cash)
        salon = grocer(3, owners=(), category="Services", staff=5, production_capacity_units=12.0, lost_sales_streak=0)
        everyone = [*people, factory.household(household_id=99, cash_balance=0.0)]
        economy = Economy(everyone, [salon, *shops] if hairdresser else list(shops), factory.government(), bank=bank)
        bank.total_deposits = sum(p.bank_deposit for p in people)
        economy.payment_book = PaymentBook(economy, timing="income_first")
        economy.current_tick, economy.in_warmup, economy.warmup_ticks = 200, False, 10
        economy.target_total_firms = 1
        economy._cushion_wanted = {p.household_id: wanted for p in everyone}
        return economy
    return build


def _opened(economy):
    before = set(economy.firm_lookup)
    economy._maybe_create_new_firms()
    economy._maybe_open_second_shop()
    new = [firm for firm in economy.firms if firm.firm_id not in before]
    assert len(new) <= 1
    return new[0] if new else None


def test_an_owner_whose_shop_is_full_opens_another(person, grocer, town):
    owner, first = person(), grocer(quality_level=9.0, people_hired=40, experience_worth=0.7)
    economy = town([owner, person(6)], [first])
    assert not second_shops.has_room_to_grow(first)
    second = _opened(economy)
    assert second.second_shop and second.good_category == "Food"
    assert second.owners == [1] and second.ceo_household_id == 6 and second.firm_id > first.firm_id
    assert second.cash_balance == STAKE and owner.cash_balance == 30_000.0 - STAKE and not economy.bank.active_loans
    assert owner.last_tick_ledger["other"] == -STAKE and owner.shop_changed_tick == 200
    assert (second.price, second.quality_level, second.people_hired, second.experience_worth) == (4.0, 9.0, 40, 0.7)


# --- who ----------------------------------------------------------------------

@pytest.mark.parametrize("change", [
    {"health": 0.05},  # too sick to work
    {"medical_training_status": "student"},
    {"cash_balance": 2_000.0 + STAKE - 1.0},  # would eat into the savings they want
    {"shop_changed_tick": 160},  # opened or lost a shop 40 weeks ago
])
def test_who_cannot_open_another_shop(person, grocer, town, change):
    assert _opened(town([person(**change)], [grocer()])) is None


@pytest.mark.parametrize("trouble", [
    {"survival_mode": True}, {"saving_for_space": True}, {"owner_lean_weeks": 1}, {"payment_wage_arrears": 5.0},
])
def test_every_shop_they_have_must_be_doing_well(person, grocer, town, trouble):
    services = {"category": "Services", "production_capacity_units": 40.0, "staff": 10}
    assert _opened(town([person()], [grocer(), grocer(9, **services)])) is not None
    assert _opened(town([person()], [grocer(), grocer(9, **services, **trouble)])) is None
    assert _opened(town([person()], [grocer(), grocer(9, owners=(2,), **services, **trouble)])) is not None  # not theirs


@pytest.mark.parametrize("ambition,weeks", [(1.0, 52), (0.5, 104), (0.0, 156)])
def test_the_keenest_wait_a_year_the_most_content_three(person, grocer, town, ambition, weeks):
    def opens(since):
        shop = grocer(owner=OwnerCharacter(ambition, 0.5, 0.5, 0.5))
        return _opened(town([person(shop_changed_tick=200 - since)], [shop])) is not None
    assert opens(weeks) and not opens(weeks - 1)


def test_losing_a_shop_starts_the_wait_again(person, grocer, town):
    """Otherwise the money a failed shop returns would open the next one the same week."""
    owner, failed = person(cash_balance=500.0), grocer(9, cash_balance=25_000.0, owner_lean_weeks=60, last_profit=0.0)
    economy = town([owner], [grocer(), failed])
    economy._handle_firm_exits()
    assert failed not in economy.firms and owner.cash_balance == 25_500.0
    assert owner.shop_changed_tick == 200 and _opened(economy) is None
    economy.current_tick += 52
    assert _opened(economy) is not None


def test_a_landlord_can_open_a_shop_and_a_newcomer_cannot_when_the_town_is_full(factory, person, grocer, town):
    house = factory.firm(firm_id=2, category="Housing", is_baseline=True, owners=[5], max_rental_units=10)
    landlord = person(5)
    shop = _opened(town([landlord, person(6)], [house, grocer(owners=())]))
    assert shop.owners == [5] and shop.price == 8.0
    assert shop.owner == draw_person(int(CONFIG.random_seed), 5)
    assert _opened(town([person(6)], [grocer(owners=())])) is None


# --- which trade --------------------------------------------------------------

def test_a_shop_with_room_grows_instead(person, grocer, town):
    small = grocer(staff=3)
    assert small._earns_their_pay(4)
    assert _opened(town([person()], [small])) is None
    assert _opened(town([person()], [grocer(lost_sales_streak=2)])) is None  # a short rush


def test_most_shops_of_the_trade_have_to_be_full(person, grocer, town):
    quiet = lambda firm_id: grocer(firm_id, owners=(), lost_sales_streak=0)
    assert _opened(town([person()], [grocer(), quiet(9)])) is not None
    assert _opened(town([person()], [grocer(), quiet(9), quiet(10)])) is None


def test_a_trade_without_any_shop_is_left_to_newcomers(person, grocer, town):
    assert _opened(town([person()], [grocer(lost_sales_streak=0)], hairdresser=False)) is None


def test_a_queue_in_services_counts_only_when_every_place_is_filled(factory, person, grocer, town):
    """Its books also count people whom a neighbour with free places served."""
    house = factory.firm(firm_id=2, category="Housing", is_baseline=True, owners=[1], max_rental_units=10)
    def opens(places):
        salons = [grocer(i, owners=(), category="Services", staff=5, price=20.0, production_capacity_units=places) for i in (8, 9)]
        return _opened(town([person()], [house, *salons, grocer(10, owners=(), lost_sales_streak=0)]))
    assert opens(5.0).good_category == "Services" and opens(12.0) is None


@pytest.mark.parametrize("theirs,others,allowed", [((24.0,), 76.0, True), ((25.0,), 75.0, False), ((13.0, 13.0), 74.0, False)])
def test_nobody_opens_another_shop_once_theirs_sell_a_quarter(person, grocer, town, theirs, others, allowed):
    """All their shops of the trade count together, against everything sold there. What they sell elsewhere does not."""
    own = [grocer(8 + n, last_units_sold=sold) for n, sold in enumerate(theirs)]
    rival = grocer(20, owners=(2,), last_units_sold=others)
    economy = town([person(), person(2, cash_balance=0.0)], [*own, rival])
    economy.firm_lookup[3].last_units_sold = 900.0
    assert (_opened(economy) is not None) == allowed


def test_the_owner_of_a_full_services_shop_adds_places_instead(person, grocer, town):
    salon = grocer(category="Services", staff=5, price=20.0, production_capacity_units=5.0)
    assert second_shops.crowded(salon)
    assert _opened(town([person()], [salon, grocer(9, owners=(), lost_sales_streak=0)])) is None


# --- why ----------------------------------------------------------------------

def test_it_has_to_leave_an_ordinary_wage_after_the_managers_pay(person, grocer, town):
    """An ordinary wage is $45, and a manager earns three of them."""
    opens = lambda margin, **more: _opened(town([person(), person(6)], [grocer(owner_margin=margin, **more)])) is not None
    assert opens(0.10) and not opens(0.08)  # $200 and $160 a week
    assert opens(0.03, ceo_household_id=6) and not opens(0.02, ceo_household_id=6)  # they run none yet: $60 and $40


def test_without_a_shop_in_the_trade_they_guess_like_a_founder(monkeypatch, factory, person, grocer, town):
    house = factory.firm(firm_id=2, category="Housing", is_baseline=True, owners=[1], max_rental_units=10)
    def opens(keeps):
        monkeypatch.setattr(second_shops, "expected_to_keep", lambda *_: keeps)
        return _opened(town([person()], [house, grocer(owners=())])) is not None
    assert opens(45.0) and not opens(44.0)


# --- money --------------------------------------------------------------------

def test_savings_at_the_bank_count_as_far_as_the_bank_can_pay(person, grocer, town):
    saver = lambda: person(cash_balance=100.0, bank_deposit=20_000.0)
    rich = saver()
    economy = town([rich], [grocer()])
    assert _opened(economy).cash_balance == STAKE
    assert rich.cash_balance + rich.bank_deposit == pytest.approx(20_100.0 - STAKE)
    assert economy.bank.cash_reserves == pytest.approx(100_000.0 - 9_900.0)
    assert _opened(town([saver()], [grocer()], bank_cash=5_000.0)) is None


def test_the_opening_money_does_not_flow_straight_back(person, grocer, town):
    owner = person()
    shop = _opened(town([owner], [grocer()]))
    people = {1: owner}
    shop.last_tick_total_costs = 400.0
    assert shop.pay_out_spare_cash(people, lambda _: False) == 0.0
    assert shop.distribute_profits(people) == 0.0
    shop.net_profit = 300.0
    assert 0.0 < shop.distribute_profits(people) < 300.0  # a share of what it earned


# --- running it ---------------------------------------------------------------

def test_one_person_runs_one_shop_and_hires_for_the_next(person, grocer, town):
    """The manager is whoever knows the trade best, but nobody with a business of their own."""
    people = [person(), person(5, category_experience={"Food": 900}), person(6, category_experience={"Food": 90}),
              person(7, category_experience={"Services": 300})]
    economy = town(people, [grocer(), grocer(9, owners=(5,), lost_sales_streak=0)])
    assert second_shops.pick_manager(economy, 1, "Food") == 6
    assert second_shops.pick_manager(economy, 7, "Food") == 7  # runs none yet
    assert _opened(economy).has_hired_manager


def test_without_anyone_to_run_it_the_shop_does_not_open(person, grocer, town):
    owner = person()
    economy = town([owner, person(5)], [grocer(), grocer(9, owners=(5,), lost_sales_streak=0)])
    economy.bank.owner_household_ids = [99]  # a share in the bank is a business too
    assert second_shops.pick_manager(economy, 1, "Food") is None
    assert _opened(economy) is None and owner.cash_balance == 30_000.0 and owner.shop_changed_tick == 0


def test_a_hired_manager_opens_no_shop_of_their_own(monkeypatch, person, grocer, town):
    monkeypatch.setattr(founders, "optimism", lambda *_: 1.4)
    def newcomer_opens(**shop):
        economy = town([person(cash_balance=0.0), person(6, category_experience={"Food": 100})], [grocer(second_shop=True, **shop)])
        economy.target_total_firms = 5
        economy._maybe_create_new_firms()
        return len(economy.firms) == 3
    assert newcomer_opens() and not newcomer_opens(ceo_household_id=6)


def test_a_hired_managers_pay_is_a_cost_to_the_owner(person, grocer, town, settings):
    """The shop sells for $100 a week, its one worker costs $40 and a hired manager three times that."""
    def week(manager):
        shop = grocer(staff=0, second_shop=True, ceo_household_id=manager, last_profit=300.0, capital_stock=0.0, cash_balance=9_000.0)
        shop.employees, shop.actual_wages, shop.last_tick_total_costs = [2], {2: 40.0}, 40.0
        owner = person()
        economy = town([owner, person(2, employer_id=8, wage=40.0), person(6)], [shop])
        economy.payment_book.settle_income({2: 40.0})
        assert economy.payment_book.funded_ceo[8] == 120.0
        shop.apply_sales_and_profit({"units_sold": 10.0, "revenue": 100.0, "committed_sale_book": True})
        return shop, shop.distribute_profits({1: owner})
    run_by_owner, dividend = week(manager=1)
    assert left_last_week(run_by_owner, settings.firms) == 60.0 and dividend > 0.0
    run_by_manager, dividend = week(manager=6)
    assert left_last_week(run_by_manager, settings.firms) == -60.0 and dividend == 0.0
    # Not a reason to do without staff who earn their pay.
    assert run_by_manager.last_profit == run_by_owner.last_profit == 60.0
    shown = [build_firm_list(SimpleNamespace(firms=[shop]))[0]["lastProfit"] for shop in (run_by_owner, run_by_manager)]
    assert shown == [60.0, -60.0]  # what people see is what is left after a hired manager


def test_a_services_price_covers_a_hired_manager(grocer, settings):
    def sales(staff, **more):
        """What it wants to sell, in wages, so that the owner reaches their goal of 14%."""
        salon = grocer(category="Services", staff=staff, production_capacity_units=staff, quality_level=10.0,
                       profit_goal=0.14, second_shop=True, **more)
        price_for_goal(salon, settings.firms)
        return staff * (1.0 + salon.service_target_markup_after_tax)
    assert sales(5) == pytest.approx(5 + 1)  # a small one: one wage for the owner next to five
    assert sales(5, ceo_household_id=6) == pytest.approx((5 + 3) / 0.86)
    assert sales(35) == pytest.approx(35 / 0.86)
    assert sales(35, ceo_household_id=6) == pytest.approx((35 + 3) / 0.86)


def test_the_owner_still_decides_about_the_money_of_a_shop_someone_else_runs(person, grocer, town):
    shop = grocer(second_shop=True, ceo_household_id=6, bank_loan_remaining=4_000.0)
    owner, manager = person(), person(6, cash_balance=9_000.0)
    economy = town([owner, manager], [shop])
    assert founders.founder_spare_savings(economy, shop) == 28_000.0
    assert founders.bank_money(economy, shop) == 4_000.0
    assert founders.manager_pay_limit(economy, shop, 45.0) == float("inf")
    amount, _ = founders.take_out_savings(economy, shop, 5_000.0)
    founders.put_savings_in_shop(economy, shop, amount)
    assert amount == 5_000.0 and owner.cash_balance == 25_000.0 and manager.cash_balance == 9_000.0


def test_both_shops_are_run_the_owners_way(person, grocer, town, settings):
    first = grocer()
    give_character(first, settings.firms, 7)
    second = _opened(town([person(), person(6)], [first]))
    same = ("owner", "risk_tolerance", "sales_expectation_alpha", "price_adjustment_rate", "max_hires_per_tick",
            "max_fires_per_tick", "profit_goal", "owner_margin", "min_price")
    assert [getattr(second, name) for name in same] == [getattr(first, name) for name in same]
    assert second.units_per_worker != first.units_per_worker  # how well a place works out is luck
    assert first.owner == draw_character(7, first.firm_id)[0]


def test_a_shop_they_run_says_more_about_them_than_one_they_share(grocer):
    shared = grocer(3, owners=(2, 1), owner=OwnerCharacter(0.1, 0.1, 0.1, 0.1), age_in_ticks=300)
    assert second_shops.character_of(1, [shared]) == shared.owner
    assert second_shops.character_of(1, [shared, grocer(8)]) == KEEN


def test_an_owners_other_shop_is_no_rival(person, grocer, town, settings):
    """A cheaper shop that grew makes an owner settle for less, unless it is their own."""
    def goal_after(owners):
        # Both people have the same character, so only who owns the shop differs.
        shops = [grocer(8, price=5.0, staff=20, last_units_sold=100.0), grocer(9, price=4.0, staff=20, owners=owners)]
        economy = town([person(), person(2)], shops)
        for shop in shops:
            shop.profit_goal = 0.04
        start = shops[0].profit_goal
        for week in range(60):
            shops[0].last_units_sold *= 0.98
            shops[1].employees.append(5_000 + week)
            learn_from_last_week(economy, settings.firms)
        return start - shops[0].profit_goal
    assert goal_after((2,)) > 0.0 and goal_after((1,)) == 0.0


# --- newcomers and the whole town ---------------------------------------------

def test_a_second_shop_takes_no_newcomers_place(monkeypatch, person, grocer, town):
    monkeypatch.setattr(founders, "optimism", lambda *_: 1.4)
    extra = grocer(9, owners=(3,))
    extra.second_shop = True
    economy = town([person(6, category_experience={"Food": 100})], [grocer(owners=(3,)), extra])
    economy.target_total_firms = 3
    assert economy._usual_firm_count() == 2
    economy._maybe_create_new_firms()
    assert economy.firms[-1].owners == [6] and not economy.firms[-1].second_shop


def test_queued_shops_do_not_wait_for_second_shops_either(grocer, person, town):
    extra = grocer(9, owners=(3,))
    economy = town([person()], [grocer(owners=(3,)), extra])
    owner = person(5)
    economy.households.append(owner)
    economy.household_lookup[5] = owner
    economy.queued_firms = [grocer(20, owners=(5,))]
    economy.target_total_firms = 2.5  # room for three
    economy._activate_queued_firms()
    assert economy.queued_firms  # three are open
    extra.second_shop = True
    economy._activate_queued_firms()
    assert not economy.queued_firms and owner.shop_changed_tick == 200  # their wait starts with this one


def test_public_works_and_private_shops_number_themselves_apart(person, grocer, town):
    """Numbers of private shops are never used twice, also after one closed. Public works take the next free one."""
    economy = town([person()], [grocer()])
    economy._next_private_firm_id = 12
    assert economy._next_firm_id() == 9 and economy._next_private_shop_id() in (9, 12)
    assert _opened(economy).firm_id != 8


def _run(weeks, seed=42):
    """A town of 300 people. Returns it, the money in it each week, and every second shop there was."""
    setup = SimpleNamespace(num_households=300, num_firms=5, enable_llm_government=False, initial_policy={},
                            disable_stabilizers=False, disabled_agents=[], payment_sequence="income_first")
    held, shops = [], {}
    with use_config(clone_config()), contextlib.redirect_stdout(io.StringIO()):
        economy, _ = build_economy_from_setup(setup, seed)
        for _ in range(weeks):
            economy.step()
            held.append(total_money_net_of_injections(economy))
            assert len({firm.firm_id for firm in economy.firms}) == len(economy.firms)
            shops.update({firm.firm_id: firm for firm in economy.firms if firm.second_shop})
    return economy, held, shops


def test_a_whole_town_opens_second_shops_and_its_money_adds_up():
    _, held, shops = _run(125)
    assert shops and all(len(shop.owners) == 1 for shop in shops.values())
    assert any(shop.people_hired > 0 and shop.last_revenue > 0.0 for shop in shops.values())
    assert max(held) - min(held) < 1e-4
