// Settings for the Smash house leaderboard at /smash/.
// On localhost the page ignores both and uses the dev server at http://localhost:8642.
module.exports = {
  // Where the page reads the boards from: the state.json the server exports, published on
  // a static host. A path on this site ("/smash/data/state.json") or a full https URL.
  stateUrl: process.env.SMASH_STATE_URL || "",
  // Public HTTPS address of the write endpoints on the Mac mini (no trailing slash).
  // Empty means the page is read-only.
  apiBase: process.env.SMASH_API || "",
};
