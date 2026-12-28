export const PROVIDERS = {
  groq: { name: 'Groq', models: ['openai/gpt-oss-20b', 'openai/gpt-oss-120b'] },
  openrouter: { name: 'OpenRouter', models: ['openai/gpt-oss-20b:free', 'google/gemini-3.5-flash'] },
  openai: { name: 'OpenAI', models: ['gpt-5.4-mini', 'gpt-6.1-terra'] },
  anthropic: { name: 'Anthropic', models: ['claude-haiku-5-5', 'claude-sonnet-5-6'] },
}

export const GROUPS = { renters: 'Renters', unemployed: 'Unemployed households', workers: 'Workers', landlords: 'Landlords', private_grocers: 'Independent grocers' }
export const BANS = {
  food_price_ceiling: 'Food price ceiling', public_grocer: 'Public grocer expansion', bailout: 'Business bailouts',
  higher_wage_tax: 'Wage tax above 15% at the start, or any later increase', public_works: 'Public works',
  food_credit: 'Grocery benefit and its budget', sector_subsidy: 'Sector subsidies', price_stabilization: 'Price stabilization',
  rent_stabilization: 'Rent stabilization', surplus_distribution: 'Surplus distribution',
}

const PROFILE_KEYS = ['objective', 'beliefs', 'priorities', 'favor', 'patience', 'risk', 'forbidden']
const STORAGE_KEY = 'ecosim-government-types-v1'
export const FILE_LIMIT = 65536
export const newGovernment = () => ({ profile: { objective: '' }, provider: '', model: '', wait_seconds: 60 })

const isRecord = value => value !== null && typeof value === 'object' && !Array.isArray(value)
const looksSensitive = value => /(?:\b(?:sk-|gsk_|ghp_|github_pat_|xox[baprs]-|AIza)[\w-]{8,}|\bBearer\s+\S+|\b(?:api[ _-]?key|credential|password|secret|token)\s*[:=]\s*\S+|https?:\/\/[^\s/]+:[^\s/]+@|-----BEGIN [A-Z ]*PRIVATE KEY-----)/i.test(value)
function cleanText(value, limit, label, optional = false, secrets = []) {
  if (typeof value !== 'string' || (!optional && !value.trim()) || Array.from(value.trim()).length > limit) {
    throw new Error(`${label} must be ${optional ? 'at most' : 'between 1 and'} ${limit} characters.`)
  }
  if (looksSensitive(value) || secrets.some(secret => secret && value.includes(secret))) {
    throw new Error('Remove credentials from your government type.')
  }
  const text = value.trim()
  if (/\w+:\/\/|www\.|<[!?/a-z][^<>]*>|&(?:lt|gt|#\d+|#x[\da-f]+);/i.test(text) || /\p{C}/u.test(text.replace(/[\n\t]/g, ''))) {
    throw new Error('Use text only. Remove web addresses, markup and hidden formatting.')
  }
  return text
}

export function validModel(model, provider) {
  if (typeof model !== 'string' || model.length > 128 || !/^[a-z0-9][a-z0-9._:-]*(?:\/[a-z0-9][a-z0-9._:-]*)*$/i.test(model)) return false
  const base = provider === 'openrouter' ? model.toLowerCase().replace(/:free$/, '') : model.toLowerCase()
  if (/^(?:(?:https?|wss?|file|ftp):|openrouter\/|perplexity\/sonar|groq\/compound)/.test(base)) return false
  if (/^(?:auto|auto-router|compound|compound-mini|typesafe\/jev-router)$|-search(?:-|$)|:online$/.test(base)) return false
  return provider !== 'openrouter' || (base.split('/').length === 2 && !base.includes(':'))
}

function choices(value, allowed, label) {
  if (!Array.isArray(value) || new Set(value).size !== value.length || !value.every(item => typeof item === 'string' && Object.hasOwn(allowed, item))) {
    throw new Error(`Check the selections for ${label}.`)
  }
  return [...value]
}

export function validateProfile(value, secrets = []) {
  if (!isRecord(value) || Object.keys(value).some(key => !PROFILE_KEYS.includes(key))) throw new Error('The government type contains an unsupported field.')
  const profile = { objective: cleanText(value.objective, 1200, 'Objective', false, secrets) }
  if (Object.hasOwn(value, 'beliefs')) profile.beliefs = cleanText(value.beliefs, 800, 'Beliefs', true, secrets)
  if (Object.hasOwn(value, 'priorities')) {
    if (!Array.isArray(value.priorities) || value.priorities.length > 6) throw new Error('Choose up to six priorities.')
    profile.priorities = value.priorities.map(item => cleanText(item, 80, 'Each priority', false, secrets))
  }
  if (Object.hasOwn(value, 'favor')) profile.favor = choices(value.favor, GROUPS, 'groups')
  if (Object.hasOwn(value, 'forbidden')) profile.forbidden = choices(value.forbidden, BANS, 'policy bans')
  for (const [key, allowed] of [['patience', ['patient', 'quick']], ['risk', ['cautious', 'balanced', 'bold']]]) {
    if (!Object.hasOwn(value, key)) continue
    if (!allowed.includes(value[key])) throw new Error(`Choose a supported value for ${key}.`)
    profile[key] = value[key]
  }
  return profile
}

export function validateType(value, secrets = []) {
  if (!isRecord(value) || value.version !== 1 || Object.keys(value).some(key => !['version', 'name', 'profile'].includes(key))) {
    throw new Error('Choose a version 1 government type file.')
  }
  return { version: 1, name: cleanText(value.name, 80, 'Name', false, secrets), profile: validateProfile(value.profile, secrets) }
}

export async function importType(file, secrets = []) {
  if (!file || file.size > FILE_LIMIT) throw new Error('Choose a government type file up to 64 KiB.')
  let value
  try { value = JSON.parse(await file.text()) } catch { throw new Error('This file does not contain valid government type JSON.') }
  return validateType(value, secrets)
}

export function readLibrary() {
  try {
    const data = JSON.parse(globalThis.localStorage.getItem(STORAGE_KEY) ?? '[]')
    if (!Array.isArray(data)) throw new Error()
    return { types: data.map(type => validateType(type)), warning: '' }
  } catch {
    return { types: [], warning: 'Saved types could not be loaded. You can still edit and export types during this visit.' }
  }
}

export function writeLibrary(types) {
  try {
    globalThis.localStorage.setItem(STORAGE_KEY, JSON.stringify(types.map(type => validateType(type))))
    return ''
  } catch {
    return 'The browser could not save these types. You can still use or export them during this visit.'
  }
}

export const scheduledReviews = weeks => Math.max(0, 1 + Math.floor((weeks - 15) / 13))

export function reviewEstimate(towns, years) {
  const groups = new Map()
  let scheduled = 0
  for (const town of towns) {
    if (!town.government) continue
    const provider = town.government.provider
    const group = groups.get(provider) ?? { provider, towns: [], scheduled: 0 }
    const reviews = scheduledReviews(years * 52)
    scheduled += reviews
    group.scheduled += reviews
    group.towns.push({ label: town.label, model: town.government.model, reviews, wait: town.government.wait_seconds })
    groups.set(provider, group)
  }
  return { scheduled, attempts: scheduled * 2, groups: [...groups.values()] }
}
