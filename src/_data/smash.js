// Settings for the Smash house leaderboard at /smash/.
module.exports = {
  // Public HTTPS address of the server running on the Mac mini (no trailing slash),
  // for example "https://mini.your-tailnet.ts.net". On localhost the page uses
  // http://localhost:8642 and ignores this.
  apiBase: process.env.SMASH_API || "",
};
