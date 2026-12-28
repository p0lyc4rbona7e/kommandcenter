// Standard short-context USD per million tokens. See docs/budgets.md.
function rate(input, cached, cacheWrite, output) {
  return { input, cached, cacheWrite, output }
}
export const presets = {
  codex: {
    'GPT-6.3 Astra': rate(8, 0.4, 10, 40),
    'GPT-6.2 Sol': rate(2, 0.1, 2.5, 10),
    'GPT-5.4': rate(2.5, 0.25, null, 15),
    'GPT-5.4 mini': rate(0.75, 0.075, null, 4.5),
  },
  claude: {
    'Opus 5.6': rate(4, 0.2, 5, 20),
    'Sonnet 5.6': rate(2, 0.1, 2.5, 10),
    'Sonnet 4.6': rate(3, 0.3, 3.75, 15),
    'Opus 4.6': rate(5, 0.5, 6.25, 25),
  },
}
export const defaultModels = { codex: 'GPT-6.3 Astra', claude: 'Opus 5.6' }
export const defaultRates = {
  codex: presets.codex[defaultModels.codex],
  claude: presets.claude[defaultModels.claude],
}
export function profile(provider, rates) {
  return (
    Object.keys(presets[provider]).find((name) =>
      Object.entries(presets[provider][name]).every(([k, v]) => rates[k] === v),
    ) ?? 'Custom'
  )
}
