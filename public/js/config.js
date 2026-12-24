// Sign-in details built into the published page.
//
// Leave these empty in the repository. When the page is published, the Deploy
// workflow rewrites this file with the repository secrets FIRST_API_USERNAME,
// FIRST_API_KEY and TBA_API_KEY, so the live page works without anyone pasting
// anything. With no secrets set, the page asks for them in Settings.
export const BUILT_IN_FIRST_USERNAME = '';
export const BUILT_IN_FIRST_KEY = '';
export const BUILT_IN_API_KEY = '';
// The version of the published page. The deploy fills it in; empty when run from the repository.
export const BUILD = '';
