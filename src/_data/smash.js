// Settings for the Smash house leaderboard at /smash/.
// On localhost the page ignores both and uses the dev server at http://localhost:8642.
module.exports = {
  // Where the page reads the boards from, with {key} where the long random part goes:
  // The boards are on Cloudflare R2 behind this subdomain. The address is not a secret; the key is.
  // The key itself is never written here. It is EXPORT_KEY on the server and reaches
  // players in the link they are sent: https://abdoulndiongue.com/smash/#k=<key>
  stateUrl: process.env.SMASH_STATE_URL || "https://boards.abdoulndiongue.com/smash/{key}/state.json",
  // Public HTTPS address of the write endpoints on the Mac mini (no trailing slash).
  // It is a tunnel to the mini and may be switched off: the page then says the server cannot
  // be reached and keeps logged games on the phone until it is back.
  apiBase: process.env.SMASH_API || "https://smash.abdoulndiongue.com",
};
