# Meanwhile

**Take a real break while Claude works, and get pulled back the moment it's done or needs you.**

Meanwhile is a Claude Code mod for macOS. If Claude has been working for 10 seconds and you're watching Claude (the
desktop app or your terminal), it sends you to a break in Chrome:

- **YouTube**: picks up the video at the exact second you left it
- **LeetCode**: the same problem you were on (default list: Top Interview 150)
- **A blog**: the same post at the same scroll spot (default: Paul Graham's essays)

When Claude **finishes**, a glass card counts you down over the break: *"Claude's done · back in 3, 2, 1"*. It shows
one line on what Claude did. The volume fades, the video pauses, and Claude comes back to the front (the desktop app,
or your exact Terminal tab).

When Claude **needs you** (a permission prompt, or a question for you), you're brought back right away with the
reason: *"Claude edited 3 files and wants your OK to run npm install."* After you answer, if Claude keeps working
past 10 seconds, you're sent back to the break.

`/meanwhile tally` opens your day: *"Today Claude worked 2h 40m. And you watched 1 episode, solved 4 LeetCode
problems and read 2 blog posts."*

## Install

Needs macOS, Google Chrome, and Claude Code in the Claude desktop app or a terminal. Terminal.app and iTerm get their
exact tab re-selected; Ghostty, Warp and the desktop app get the app brought to the front.

```bash
claude plugin marketplace add HimanshuBarak/meanwhile
```

```bash
claude plugin install meanwhile@meanwhile
```

Then three one-time switches only you can flip:

1. **Chrome:** in the menu bar, open **View › Developer** and turn on **Allow JavaScript from Apple Events**. Meanwhile
   needs it to pause, resume and read your place.
2. **macOS:** the first time Meanwhile runs, macOS asks to let Claude (or your terminal) control **Google Chrome**.
   Click **OK**.
   (Undo it later in System Settings › Privacy & Security › Automation.)
3. Sign in to YouTube or LeetCode yourself if you want. Meanwhile never signs in to anything.

Start a new session after installing. `/meanwhile` shows whether it's on.

**Updating:** Claude Code runs a cached copy of the plugin, not this folder. After changing the code, bump `version`
in `plugin/.claude-plugin/plugin.json` and run:

```bash
claude plugin marketplace update meanwhile && claude plugin update meanwhile@meanwhile
```

## Use

| Command | What it does |
| --- | --- |
| `/meanwhile` | Status and today's one-line tally |
| `/meanwhile tally` | Opens the tally page in Chrome (`#story` on the URL gives the 9:16 version) |
| `/meanwhile off` / `on` | Turns automatic breaks off or on |
| `/meanwhile mode auto\|last\|youtube\|leetcode\|blog` | Picks which break you get |
| `/meanwhile delay 10` | How many seconds Claude works before you're switched |
| `node plugin/scripts/tally.mjs --open` | The tally page from outside Claude |

**Modes**

- `auto` (default) matches the break to the wait. Claude's turn length can't be known ahead of time, so Meanwhile
  guesses from your last 8 long turns. If they usually run past 90 s you get YouTube; if not, the short break (LeetCode).
- `last` returns to whichever break you were on last time.
- `youtube`, `leetcode` and `blog` always pick that one.

## Config

`~/.meanwhile/config.json` is written with these defaults on the first run. Edit it any time; it's read on every turn.

```json
{
  "enabled": true,
  "delaySeconds": 10,
  "countdownSeconds": 3,
  "break": "auto",
  "onlyWhenWatching": true,
  "longWaitSeconds": 90,
  "shortBreak": "leetcode",
  "showPill": true,
  "surfaces": ["terminal", "desktop"],
  "folders": [],
  "breaks": {
    "youtube": { "url": "https://www.youtube.com/watch?v=kCc8FmEb1nY" },
    "leetcode": { "url": "https://leetcode.com/studyplan/top-interview-150/" },
    "blog": { "url": "https://paulgraham.com/articles.html" }
  }
}
```

- `onlyWhenWatching`: switch only if your terminal is the front app. If you're in Figma or Slack, you're left alone.
- `showPill`: the small "Claude is working · 0:42" pill in the corner of the break.
- `surfaces`: where Meanwhile may act: `terminal`, `desktop` (the Claude app), or both.
- `folders`: limit Meanwhile to sessions in these project folders (e.g. `["~/code/my-app"]`). Empty means everywhere.
- `breaks.*.url`: where each break starts the first time. After that Meanwhile remembers your own place (the video
  you moved on to, the post you opened, the problem you're on).

State (sessions, break positions, the daily tally) is kept in `~/.meanwhile/state.json`. The tally page is written to
`~/.meanwhile/tally.html`. `~/.meanwhile/debug.log` says why Meanwhile did or didn't act on each turn ("armed",
"front app is …", "outside folders", "away", "back").

## How the tally counts

- **Claude worked**: the wall-clock time any Claude session was working today (in any folder). Overlapping
  sessions count once.
- **Episode watched**: a video you reached 90% of. Partial watching shows as minutes actually watched.
- **LeetCode problem solved**: a problem page that showed "Accepted" while you were on the break.
- **Blog post read**: a long page you scrolled at least 85% of the way through.

Meanwhile checks the front Chrome tab every 15 s while you're away, and once more when you're brought back.

## Uninstall

```bash
claude plugin uninstall meanwhile@meanwhile
```

```bash
claude plugin marketplace remove meanwhile
```

```bash
rm -rf ~/.meanwhile
```

## How it works

```
claude-break/
├── .claude-plugin/marketplace.json   the local marketplace (points at ./plugin)
├── plugin/                           the mod itself, the only part Claude Code copies
│   ├── .claude-plugin/plugin.json
│   ├── hooks/hooks.json, register.ts
│   ├── mac/chrome.applescript, page.js
│   ├── tally/tally.html
│   └── scripts/tally.mjs
├── capture/                          screenshots and recordings for the video (CAPTURES.md)
└── demo/                             an empty folder for demo sessions
```

The mod uses Claude Code's hooks-module API (`plugin/hooks/register.ts`):

- `turn.start` arms a timer for `delaySeconds`. When it fires and Claude is still working, `goAway` opens the break.
- `turn.complete` starts the soft landing and prints the context line under Claude's answer.
- `classic.PermissionRequest`, the `AskUserQuestion` tool and non-idle `classic.Notification`s call `needsYou`,
  which brings you back at once.
- After each tool call it re-arms, so once you approve something you go back on the break.

The Mac side is plain AppleScript (`plugin/mac/chrome.applescript`: find, open and focus a tab, run page JS) plus a
small in-page script (`plugin/mac/page.js`). The page script reads and sets the video time, scroll and LeetCode result, and draws
the pill and the countdown card. It builds the DOM by hand, since YouTube enforces Trusted Types. Terminal.app and
iTerm get their exact tab re-selected by its tty. YouTube ads are recognised, so they never count as an episode and
never overwrite your spot.

The plumbing pattern follows [jarrodwatts/intermission](https://github.com/jarrodwatts/intermission) (MIT), which drops
you into Doom instead.

MIT licensed.
