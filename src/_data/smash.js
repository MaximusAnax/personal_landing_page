// Settings for the Smash house leaderboard at /smash/.
// On localhost the page ignores both and uses the dev server at http://localhost:8642.
module.exports = {
  // Where the page reads the boards from, with {key} where the long random part goes:
  //   "https://boards.example.com/smash/{key}/state.json"
  // The key itself is never written here. It is EXPORT_KEY on the server and reaches
  // players in the link they are sent: https://abdoulndiongue.com/smash/#k=<key>
  stateUrl: process.env.SMASH_STATE_URL || "",
  // Public HTTPS address of the write endpoints on the Mac mini (no trailing slash).
  // Empty means the page is read-only.
  apiBase: process.env.SMASH_API || "",
};
