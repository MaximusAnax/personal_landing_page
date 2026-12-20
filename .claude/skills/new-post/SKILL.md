---
name: new-post
description: Publish or update a blog post on abdoulndiongue.com. Use when Abdoul shares a draft, says "publish this post", "add a blog post", "new post", or asks to change an existing post or its motif. Turns the draft into a Markdown post, finds the visual (motif) that makes each post its own, and previews the result before anything goes live.
---

# New post

Every post uses one reading template (`src/_includes/layouts/post.njk`, styled by `assets/css/reader.css`). The template is what keeps posts consistent, so a post never needs its own CSS or layout. The only per-post design decision is the **motif**: one visual idea taken from the story itself.

The reader comes first. If a choice makes the post harder to read, don't make it.

## Steps

### 1. Put the draft in the repo, wording intact

Create `src/blog/posts/<slug>.md` with this front matter:

```yaml
---
layout: layouts/post.njk
title: ...
description: One or two lines; shown as the italic dek and in link previews.
date: YYYY-MM-DD
tags: [building, learning]
permalink: /blog/<slug>/
---
```

Do not rewrite Abdoul's sentences, punctuation or paragraphing. Fix only what he asks you to fix. If something looks like a typo, ask.

### 2. Mark the beats (sparingly)

A beat is a paragraph that is one short sentence and carries a turn in the story ("I believed.", "Keep playing."). Mark it so it sets large:

```html
<p class="beat">I believed.</p>
```

Rules: only sentences Abdoul already wrote as their own paragraph; five or fewer per post; never two in a row.

Other building blocks the stylesheet already supports, all optional:

- Voices piling on: `<div class="room"><p>"..."</p><p>"..."</p></div>` (up to three lines).
- A small table of figures the text states: `<figure class="ledger"><table>...</table></figure>`. The last row is the total.
- Section breaks: a Markdown `---` renders as the star.
- Standard Markdown headings, lists, links, block quotes, images and code blocks.

### 3. Find the post's visual (every post, never skipped)

Abdoul wants every post to have something unique to it worked in. The default is a motif. This step applies even when he says the post is final, asks for only the text to be added, or names a plain post as the template: the motif changes no wording, so raise it anyway.

Read the draft and look for:

1. **The story's central object or arc.** A score, a countdown, a route, a ledger, repeated attempts, a before and after, a build going from v0 to v3.
2. **A real start and a real end** that reading progress can travel between. The scoreboard goes from 49-76 to 107-106. The maze goes from entrance to exit.
3. **Facts in the text.** Every number or label the motif shows must be stated in the post.

Then do one of two things, always before asking to publish:

- **There is a fit:** go to step 4.
- **Nothing fits well:** tell Abdoul so, give your best idea anyway, and ask whether he wants it or a plain post. Only he can choose plain. Record that choice as `motif: false` in the front matter.

Never publish a post with no `motif` setting. The build prints a `[motif]` warning for one.

### 4. Reuse a motif, or propose one new one

Check the library first:

| Motif | Fits a story about | Settings |
|---|---|---|
| `scoreboard` | two sides and a score that changes: a game, a race, a bet, me against a deadline; margin cards show the score at chosen paragraphs, one can play the game out; on phones the top-bar readout is the board made small (a dark chip) | documented at the top of `src/_includes/motifs/scoreboard.njk` |
| `maze` | finding a route: building from zero, a search, getting unstuck; margin mazes of chosen sizes solve beside chosen paragraphs (or list items) | documented at the top of `src/_includes/motifs/maze.njk` |
| `doors` | three tries at the same door and the answer each time; drawn for "Let them say no", so reuse only for a story with a door of its own | documented at the top of `src/_includes/motifs/doors.njk` |
| `blocks` | rearranging the same pieces into something new; drawn for "I solve, therefore I am" (kitchen equipment drawn from above, a grill with patties, fryer baskets and shake cups, ordered into stations and then restacked into a building whose beam, columns and windows are those same pieces, with the next floor outlined above it, planned but not built), so reuse only for a close match | documented at the top of `src/_includes/motifs/blocks.njk` |

To use one, add a `motif:` block to the post's front matter. See the existing posts for working examples. Reuse only when it truly fits; the point is that each post feels like its own story. Build the motif from an image the post itself contains (the door in "Let them say no", the kitchen stations and the architect father in "Never Quite Solved"), not from a generic chart of its facts.

If no existing motif fits, **propose** one new motif to Abdoul in a short message before building it: what it shows at the start, what it shows at the end, what moves as the reader scrolls, and which sentences in the post supply the facts. Build it only after he says yes. Taste is his call.

### 5. Building a new motif

A motif is two files with the same name:

- `src/_includes/motifs/<name>.njk`: the markup. The post layout includes it twice with `slot` set to `"panel"` (under the title) and `"closing"` (after the prose). Render nothing for a slot you don't use. Start the file with a comment that documents the front matter settings.
- `assets/js/motifs/<name>.js`: registers `window.Motifs.<name> = function (ctx) { return { update(p), resize(), redraw() }; }`. `ctx` is `{ article, config, inst, root, kit }`; `p` is reading progress from 0 to 1; `inst` is the small readout in the top bar. `assets/js/reader.js` is the host and has the contract in its header comment.

Readers miss a readout tucked in the corner of the bar, so a motif works in two modes, using `ctx.kit`:

- **Wide screens (1160px and up), pieces in the margin.** Break the visual into pieces and put each one in the page margin beside the paragraph it belongs to, changing as the reader scrolls past that paragraph. `kit.aside(paragraph, node, index, widthPx)` places a piece (even indexes on the right, odd on the left, so neighbours never collide) and hides the top-bar readout. Find paragraphs by their text before adding any aside: SVG text inside an aside joins the paragraph's text. Asides sit on the page background, so recolor them with the page tokens (`--ink`, `--accent`, `--paper`), not the panel ones.
- **Narrower (phones, tablets), the glide.** `kit.glide(source, miniEl, setup)` returns a function to call from `update()`: as the reader scrolls past the opening panel, its drawing (an SVG, an HTML block or a canvas) shrinks and glides into the top-bar slot of `miniEl` and stays there as the readout. It is scroll-linked and reverses on the way back. Use `setup(clone)` to fill or adjust the flying copy (a canvas has to be drawn into; see `maze`). If the motif has a closing panel, pass a fourth argument `{ target, setup, hide }` so the readout comes back at the end: as the closing panel's drawing (`target`) scrolls in from the bottom, the miniature leaves the bar (fading `hide`, default `miniEl`), grows, and lands on it; `target` is hidden until then, and the bar stays empty after. Draw the closing panel in its final state in narrow mode, and have the miniature reach that state before the return starts: the function returns `{ out, home, landed, from, to }` (flight progress, where the opening flight lands, and where the return starts and ends) to time it by. No return flight with reduced motion. Make the miniature look like the drawing made small, in the same proportions, so the flyer lands squarely on it (a line of text in its place reads as a swap; see the scoreboard chip). An optional fifth argument `{ fade, fadeBack, under }` shortens the cross-fade between flyer and miniature and keeps the miniature solid beneath it. Captions that describe the drawing's state should leave and arrive with it (scoreboard notes). `kit.through(el, from, to)` gives a 0-to-1 progress for a piece as its paragraph scrolls through, and still reaches 1 at the bottom of a short page.
- `kit.wide()` and `kit.still()` (reduced motion) tell the motif which mode it is in. Asides and the glide are extras; the panels must still be complete without JavaScript. All four motifs are working examples: `doors` and `blocks` (SVG), `scoreboard` (HTML), `maze` (canvas).

Constraints, all of them hard:

- One motif per post.
- Nothing moves inside the reading column. Motion lives in the panels, the margin pieces and the top-bar readout, and only in response to scrolling.
- Colors come from the tokens in `reader.css` (`--panel`, `--panel-ink`, `--panel-accent`, `--accent`). The post must look right in light and dark.
- The panel is complete without JavaScript and at 0% progress.
- No dependencies, no network requests, no invented data. If the motif interpolates between two real values, say so in a comment in its JS file.
- Add the motif to the table in step 4 of this file.

### 6. Preview before it goes live

Confirm the build prints no `[motif]` warning.

Run the dev server (`npm run dev`, or the `site` entry in `.claude/launch.json`) and look at the post at phone width and desktop width, in light and dark. Check:

- the title, dek and first paragraph are on screen without scrolling past the panel on a phone;
- beats don't stack up or overflow;
- the top-bar readout is right at the top, the middle and the bottom of the post;
- at desktop width (1160px and up): each margin piece sits beside its paragraph without touching the text or another piece, changes as that paragraph scrolls past, and the top-bar readout is hidden;
- at phone and tablet width: the opening drawing glides into the top bar as you scroll past the panel, lands as the readout, glides back when you scroll up, and nothing scrolls sideways; at the end it leaves the bar, lands exactly on the closing panel in the state the readout was in, the bar stays empty after it, and it all reverses on the way back up;
- the writing index (`/blog/`) and the home page writing section show the new post;
- the "Keep reading" link at the end goes to the next post.

Then show Abdoul the preview and wait for his go-ahead. Do not commit or push without it: pushing to `main` deploys the site.

## Updating an existing post

Edit the Markdown file. If the story's facts change, update the motif settings to match. If the motif no longer fits, propose a replacement, or set `motif: false` if Abdoul chooses plain.
