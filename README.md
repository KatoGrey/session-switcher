# Session Switcher

Session Switcher brings Claude Code, Codex, Gemini, and Cursor Agent chats into one workspace on Windows or Mac. You can resume any Claude chat as whichever of your Claude accounts you choose, and each account is locked to the email and plan it should use. The hub shows which chats are working, which are waiting on you, and how much of each plan's usage is left.

## What you need

- Windows 10 or 11, or macOS.
- Node.js (LTS), from https://nodejs.org (on a Mac, `brew install node` works too).
- Claude Code, signed in at least once. Setup can install or update it for you.
- Optional: Codex (OpenAI's coding agent) and a ChatGPT plan. Setup can install it too.

## Use your Cursor subscription

1. In **Setup → Assistants → Cursor**, turn on **Use Cursor Agent**. Choose **Install Cursor Agent** if prompted, then **Sign in with Cursor** and **Check**. The email shown here is the account that will run your chats.
2. Choose a project, open **New chat**, and select **Cursor**. Choose a model from the CLI catalog or leave the default. **Ask** explores the project read-only, **Plan** proposes the work, and **Agent** can make changes. Agent creates and edits files without asking, including outside the project folder. It asks before deleting a file or running a command that is not on your Cursor allowlist. Those approvals appear in the chat and on the hub. **Full access** never asks: edits, deletes, commands, MCP tools and web searches all run, except what your own Cursor deny list blocks. New Cursor chats start in Full access if new Claude chats start in Skip all checks, otherwise in Agent. Change it in **Setup → New Cursor chats start in**. Cursor subagents always run without asking, because nobody is there to answer; a reading-only one also runs in Ask mode, which is an instruction to Cursor and not a sandbox.
3. Open **Rules and tools → Tools**, or type `/mcp` in a Cursor chat. Cursor reads your user `~/.cursor/mcp.json` and the project’s `.cursor/mcp.json`. Approve a server or sign in to it here, then reopen the chat. Cursor needs this approval once for each project server, even with Full access. Project rules in `.cursor/rules`, `AGENTS.md`, and `CLAUDE.md` apply when Cursor runs in that folder.
4. Cursor chats run inside Switcher. To use editor features such as Tab completion on the same files, open the project’s menu and choose **Open project in Cursor editor**.

For another account, add an account ID in Setup. For example, `work` uses the environment variable `SWITCHER_CURSOR_WORK_KEY` for that account’s personal Cursor API key. Set it for the user who runs Switcher, restart the app, then choose **Check**. Each saved conversation stays attached to its original Cursor identity.

Cursor applies the usage allowance and billing settings of the account you select. The Cursor account card links to its usage dashboard. Personal and project MCP servers work over ACP. Cursor’s dashboard-only team MCP servers require a different surface. [Cursor CLI](https://cursor.com/docs/cli/overview) · [Authentication](https://cursor.com/docs/cli/reference/authentication) · [ACP and MCP support](https://cursor.com/docs/cli/acp)

## Install the app (recommended)

Download the newest installer from the [Releases page](https://github.com/KatoGrey/session-switcher/releases/latest):

- **Windows:** `SessionSwitcher-<version>-win-x64.exe`. It installs for you alone (no admin), adds Start menu and desktop shortcuts, and opens. It isn't signed, so the first time Windows says "Windows protected your PC": click **More info → Run anyway**. It updates itself: when a new version is ready it asks to restart, and open chats come back where they were (or it updates the next time you quit).
- **Mac:** `SessionSwitcher-<version>-mac-arm64.dmg` (Apple silicon) or `-mac-x64.dmg` (Intel). Open it and drag Session Switcher into Applications. It isn't signed, so the first time macOS refuses to open it: open **System Settings → Privacy & Security** and click **Open Anyway**. After that it updates itself like on Windows (it downloads the new version, checks it, and swaps it in when you restart it). Run from the disk image, or without write access to Applications, it offers the download instead. Someone with a Mac checks each new kind of change with [the Mac checkup](docs/mac-checkup.md).

Your accounts, settings and the rest live in `%APPDATA%\Session Switcher` (Mac: `~/Library/Application Support/Session Switcher`), so updates and reinstalls keep them. The first time, if it finds a folder copy of Session Switcher, it offers to bring in its accounts and settings (it copies them; the folder copy keeps working).

Closing the window keeps it running in the tray (Mac: the menu bar), so chats keep going and notifications come; **Quit** is in the tray menu and in Setup. What the installed app adds:

- **What's waiting, at a glance:** the tray icon's tooltip and menu list the chats that need you (click one to open it), the taskbar button shows their count (Mac: the Dock badge), and it flashes (bounces) when a new one needs you while you're elsewhere.
- **Taskbar shortcuts:** right-click the taskbar button for **New chat**, **Search every chat** and **Queue a task**. The tray menu has New chat and Search too.
- **From anywhere:** `Ctrl+Shift+Space` (Mac: `⌘⇧Space`) brings Session Switcher up over whatever you're doing, and puts it away again.
- **Awake while chats work:** the PC doesn't go to sleep in the middle of a reply (the screen still turns off as usual).
- **Updates in the app:** Setup → **Desktop app** shows the version, whether an update is downloading or ready, and **Check for updates**; a ready update shows as a card on the hub with **Restart to update**.
- **A browser's comforts:** right-click for spelling suggestions, cut, copy and paste, copying links and pictures; `F5` reloads, `Ctrl` `+`/`-`/`0` zooms.
- **The mini window:** Ctrl+K → **Open the mini window** is a small card that stays on top of your other apps: what needs you (approve right there), what's at work, and the account's room. It remembers where you put it.
- **Test versions first:** Setup → Desktop app → **Get test versions first** gets new versions before everyone else (they're published as pre-releases). Turn it off and the next stable version brings you back.
- Setup → **Desktop app** turns each of these on or off, with **Start with Windows** (Mac: **Open at login**), which starts it quietly in the tray.

**For someone new:** the first start opens Setup on **Getting started**: install Claude Code (a terminal runs Anthropic's installer), sign in, and optionally Codex, the phone and a two-minute tour. It goes once it's done or put away.

**When something goes wrong:** Setup → **Problems and speed** lists it, with **Ask Claude to fix this**, **Report it** (a GitHub issue for the app, filled in) and **Copy report**. Reports leave out email addresses, your name in file paths, and keys and tokens.

**Making a release:** write the notes in `docs/whats-new.md` (they become the release page and the app's What's new), then `node desktop/release.js 6.3.0 --push` sets the version, brings in the newest phone app, commits, tags and pushes. GitHub Actions (`.github/workflows/desktop.yml`) runs every test on Windows and a Mac first, and only if they all pass builds the Windows installer and the Mac apps and publishes the release; installed copies update to it. A test version (`6.3.0-beta.1`) is published as a pre-release, for copies set to get test versions. To build one here: `cd desktop && npm install && npm run dist:win`.

## Install or update a folder copy

1. Unzip this folder somewhere permanent, for example `C:\Users\<you>\Apps\Session Switcher`.
   - Updating? Unzip over the old copy. Your `accounts.json`, `history.json`, `chat-names.json`, `projects.json`, `banners.json` and `prompts.json` are kept.
   - You don't need to quit first. When you start it again, it sees that the copy still running is out of date, closes that one, and opens the new one. Chats running in the old window stop; they pick up where they left off when you open them again.
2. Double-click **Claude Switcher.vbs**. It opens as its own window, with no console.
3. Open **Setup** (the gear, top right) and click **Create desktop shortcut**.

`Start Claude Switcher.bat` does the same with a visible log window, which is useful if something goes wrong.

### On a Mac

1. Clone or unzip the folder somewhere permanent, for example `~/Apps/session-switcher`.
2. Double-click **Session Switcher.command**. It opens Session Switcher as its own Chrome window (or in your default browser without Chrome), and its Terminal window shows the log. If macOS says it can't verify the file, right-click it and choose **Open** once.
3. Open **Setup** (the gear) → **App** and click **Add to Applications**. That puts **Session Switcher** in `~/Applications`, so Spotlight and Launchpad find it, and it starts without a Terminal window.

Everything else works as on Windows: terminal chats open in Terminal (or iTerm, chosen in Setup), **Show in Finder** reveals files, and **Browse…** opens the Mac's own folder window. Claude Code keeps Mac sign-ins in the Keychain rather than in a file, and Session Switcher reads them through `claude auth status`, so each account's lock and plan work the same.

## First-time account setup

Session Switcher starts with one account, **Main account**: the Claude Code sign-in you already use.

1. **Lock your main account** (optional, recommended):
   - On its card under **Accounts and usage**, check the email shown.
   - If it's wrong, click **Switch sign-in**, enter the right email, and finish in the browser.
   - Click **Lock to this plan**. From then on, chats only open if it's still signed in as that email and organization.
2. **Add another account** (optional):
   - Click **Add another Claude account** and give it a name you'll recognize, like "Work" or "Personal".
   - Enter that account's email and finish in the browser.
   - If the sign-in page asks which organization to use, pick the one whose plan you want this account to use.
   - Click **Lock to this plan**.
   - Tip: if your browser is already signed in to a different Claude account, paste the sign-in link into a private window.

The panel at the top left of the sidebar shows which account new chats open as. Click it to switch.

## The hub

The hub is the main screen. The sidebar beside it has, from the top:

- **The hub**, **Commander** and **Routines**.
- **In focus** keeps the chats you choose above the scrolling list. A focused row can show the agent’s current tool, the question it asked, or a preview of its latest unread reply. Right-click a chat and choose **Keep in focus**, or use the focus button in its header. A closed chat stays there to reopen. The same selection appears in Switcher Lite and on devices connected to this PC. Choose **Remove from focus** when you finish.
- **Active now** shows the other open chats, with what each is doing. Click one to open it.
- **Pinned** and **Recent:** the chats you've pinned, and your six latest with their project and how long ago. **All recent chats** is at the foot.
- **Groups** and **Sub-sessions**, when you have them.
- **Your projects:** one list, newest first, with buttons for All, Claude, Codex and Gemini and a box to filter it. Folders that no longer exist are folded away at the end.

Each list folds, and stays how you left it. On the page, under the headline, a row of links jumps to each section that has something in it, with its count; each section's heading folds it. Imperial and Rebel keep their own sidebar and page. **New chat** in the top bar (or `N`, anywhere) starts a chat in any project, with any of them: it remembers who you last started with in each project, shows how much each account has left, and **Most room** picks whichever has the most left when it starts. **Together with** brings the others in from the start, taking turns or at the same time, with your first message.

Its sections, from the top:

- **The headline:** a live sentence about right now, such as "Three chats await you. One needs your OK and two have replied." It also says how much of your current account's usage is left, and when it resets.
- **Your day in numbers** (the new design): chats today against a usual day; agent time, which is how long your assistants worked today added up across chats, with the most that worked at once; tokens today against a usual day; lines changed; your streak of days in a row and your longest; and your best day. On a wide screen the last 14 days show as bars. The last 26 weeks show as squares, one a day, darker the busier; hover one to see that day. **Every day →** opens the full Tokens page.
  - Tokens and the streak come from the chats' own records, so they cover Claude and Codex chats wherever they ran. Gemini's tokens come from its chats in the app. Agent time and lines changed are counted by the app for its own chats, from every assistant; lines changed leaves out bulk changes (a reply that changed over 100 files, like a branch switch or an install), lock files and build output, and counts a file for 2,000 lines at most. Cursor doesn't report tokens.
  - **Last week:** on Mondays a card sums up the week before: tokens, chats, days worked, agent time, lines changed, the best day, the three projects that used most, and the change from the week before. **Got it** puts it away for the week; **Last week** at the foot of the squares brings it back.
- **The columns follow your screen** (the new design): on an ultrawide screen, three columns: what needs you, what's working and recent chats; your day at a glance and Companion; your accounts. On an ordinary screen, the accounts and your day share a column a third of the width. On a narrow window or a phone, one column. The bar of sections shows what has something in it and Your projects; **More** lists the rest.
- **Awaiting you:** every chat where the next move is yours.
  - **Needs your OK:** Claude wants to run a command or edit a file. You can **Allow**, **Always allow** or **Deny** right on the card.
  - **Has a question:** Claude asked a multiple-choice question. **Answer it** opens the chat.
  - **Your turn:** Claude finished and is waiting on you. The card shows its last line.
    - Type a reply right on the card and press Enter. It goes to the chat without opening it.
    - **Mark as read** moves the card out of the list. Opening the chat does the same.
  - **Waiting in its terminal:** a terminal chat that looks stuck on a prompt there.
- **At work:** chats that are thinking, writing or running a tool. Each card shows:
  - the step it's on and its latest line
  - how long the current turn has taken
  - a small activity graph
- **Pick up where you left off:** after Session Switcher restarts, the chats that were open in its window, with **Reopen them** or **Not now**.
- **Races** and **Queued:** Claude and Codex racing on the same task, and tasks waiting to start (see **Race Claude and Codex** and **Queued tasks** below).
- **Accounts and usage:** one card per account with a usage dial.
  - The inner ring is the five-hour window; the outer ring is the week.
  - The gold dots show how much of each window has passed. If the ring is ahead of the dot, you're using it faster than time passes.
  - The card also shows:
    - the reset times, with a countdown
    - per-model weekly limits and extra usage, when your plan has them
    - a warning if, at the current pace, a window runs out before it resets
  - When another account has much more room, the hub suggests switching.
- **Your projects:** the folders you've used lately, as cards with their banners (see below), plus **New project**. **All projects** lists the rest, with a filter.
- **Recent chats:** the latest chats from every folder, beside the accounts.
- **Pictures you asked to redo are back:** when a picture you've marked redo on the picture board has been made again, a line says how many, with **Review them**.
- **Two chats were changing the same file at once:** if the replies of two open chats, whichever assistants they are, overlapped and both changed the same file in the last 45 minutes, a card says which file and which chats, because the later edit may have undone the earlier one. (One after the other is fine: the second reads what the first left.) **Side by side** opens the two together, **Hide** sets it aside until it happens again. A chat it concerns has a ⚠ in its header, with the same choices and **Have this chat read them again**, which puts a sentence in the message box for you to send. Nothing is sent by itself.

The top bar is visible everywhere:

- It shows how many chats are at work and how many await you.
- It names the account in plain words: "New chats open as" on the hub, "This chat runs as" inside a chat.
- **Click it** to open a list of every account you have, Codex included. Each shows its sign-in, its plan, and bars for how much of the 5-hour window and the week is left. Click an account to make new chats open as it (one that isn't signed in starts its sign-in). The bottom row has **Add an account**, **Check usage**, **Open claude.ai** and **All accounts on the hub**.
- It shows that account's 5-hour window and week separately, each with its reset time.

The window title shows the count too, for example "(2) Session Switcher".

The lists stay put while chats work: the sidebar's folders and the chat window's **Active now** keep their order, and a new one joins at the end, so nothing moves out from under your mouse.

The first time it opens, a short tour points out the main parts. **Take the tour** in Setup or `Ctrl+K` shows it again.

Each account has its own color: a ring on its usage dial, the edge of the top bar's account panel, and a line across the top of any chat running as it.

## New project

Click **New project** (on the hub, in the sidebar, or in `Ctrl+K`) to start something new:

1. **Make a new folder**: give it a name and pick where it goes.
   - The location starts where your other projects live, and the buttons under it offer the other folders you use.
   - **Browse…** opens Windows' own folder window, or you can type or paste a path.
   - It shows the full path it will create before you click **Create project**.
   - If that folder already exists, it offers to use it as it is.
2. **Or use a folder you already have**: pick it, and it joins your projects. Nothing in it is moved or changed.
3. **Start a chat in it as** any of your Claude accounts, or Codex, or no one yet. Accounts that aren't signed in, or aren't on their locked plan, can't be picked, and each one shows how much usage it has left.
4. **Start with** a prompt if you like. It waits in the message box so you can adjust it before sending.

A new project with no chats yet appears under **No chats yet** in the sidebar until its first chat. If you change your mind, its page's **⋯** menu has **Remove from the list**. The folder itself is never deleted.

## Your projects

Every folder you've worked in is a project. The hub shows them all under **Your projects**:

- **The banner** is the project's cover picture. Session Switcher picks a picture named like `cover`, `banner`, `key-art`, `hero` or `title`, or else the largest picture near the top of the folder. Projects without pictures get a soft gradient and their initial instead.
- **Today:** how many chats, documents and pictures changed in that project today.
- **Continue** reopens its latest chat. **New chat** starts a Claude or Codex chat there, plain or from a prompt.

Click a banner and it opens into the project's own page. At the top: the chats open in that project and what each is doing, any file two of them have both changed, and where it stands in git: its branch, what's to push or pull, and its last commit. **N files not committed** opens the list, with the latest commits, **See the changes**, and **Have a chat look through these and commit them**, which puts that in a new chat's message box. (Only reading: it doesn't take git's locks, so it can't get in a chat's way.) Then the tabs:

- **Chats:** every chat in that project, with All / Claude Code / Codex filters when it has both.
- **Documents:** every markdown file in the folder, like notes, reviews, plans and release notes.
  - They're grouped into Today, This week and Earlier.
  - Type in **Filter documents** to narrow them down. **Look inside every file** then finds those words in the project's files of words, with the lines they're on; a file opens with them found.
  - Click one to read it formatted, or to copy its markdown. `Ctrl+F` finds in it, and **Open in your editor** opens a file of words in the program this computer uses for them.
  - **Notes on a document:** select a passage (or nothing, for the whole file) and press **Add a note** or `N`, and say what should change. The passage stays marked, and the notes stay with the file until you **Send to a chat**: one open in the project, one of its latest or a new one, each note with its passage, in the message box for you to read and send. A document with notes says so in the list.
- **Memory:** what Claude has noted for itself about this project, which it reads at the start of each chat, in plain words and by what it's about, with a filter. Click one to read it. **Forget** takes a wrong one out of what Claude reads; it's set aside, and can be brought back.
- **Changes:** what each reply changed, in every chat here, newest first by day, partners' work too, whether the chat's open or not, with **See the changes** for each. It's how to see what happened while you were away. (To undo one, open its chat.)
- **Gallery:** the picture board, for going through what an agent drew. (In Imperial and Rebel the gallery stays as it was, with **Review by folder** to get here.)
  - **The folders** are down the side, the ones changed last first, each with its count and how far you've got. It reads them as you open them, so a project with 20,000 pictures opens straight away. **Newest** shows the newest 300 wherever they are, **To redo** and **Kept** what you've marked in any folder.
  - **The pictures** are small copies made on the page and kept in the browser, so a folder of big files scrolls. **Size** changes them, and **All**, **To review**, **Keep** and **Redo** filter them. **Find a picture by name** looks in every folder. New pictures appear as they're made.
  - **Keep or redo:** the ✓ and ↻ on a picture, or `K` and `R` on the one you're on (arrow keys move, `U` takes a mark back). **Review N one by one** goes through them at full size: `K` keeps it and moves on, `R` marks it and asks what should change, `Enter` moves on, and everything the viewer does is there too (zoom, **Copy picture**, **Save**).
  - **Compare** (`C`) puts it beside another version: the same name in another folder, or with `-v2` or `(2)` on the end.
  - **Send the redo list** puts the list, with your notes, in a chat's message box: one open in the project, one of its latest or a new Codex, Claude or Gemini chat. When a picture is made again it comes back by itself as **Made again**, to review again, showing what you'd asked for.
  - **⋯** has **Keep the ones still to review**, **Take back the marks shown here**, **Copy what's showing as one picture** (a sheet with their names, to paste anywhere), **Put copies of what's kept in a folder** (`Kept pictures/<date>` in the project, to share them; the originals stay, nothing is overwritten), **Ask a chat to make pictures here** and **Look for new pictures**.
  - **Use as this project's banner:** the ⚑ on a picture, or its right-click menu. **⋯ → Use the automatic banner** undoes that.
  - Marks are kept on the PC (`board.json`).
  - No pictures yet? With Codex signed in, **Make a cover image with Codex** starts a chat that makes one.

Build and dependency folders like `node_modules` are skipped, so big projects stay quick. Your user folder isn't treated as a project: only its top level is shown, and it never gets a banner by itself.

## Prompts

Prompts are reusable starts for the jobs you repeat. These come with the app:

- Get oriented
- Fix a bug
- Plan a change
- Review today's changes
- Write release notes
- Write the README
- Add tests
- Cover image (runs in Codex)

`{project}` becomes the project's folder name and `{date}` today's date. For example, "Write release notes" asks for `RELEASE-NOTES-2026-10-09.md`. Anything else in braces, like `{describe what goes wrong}`, is a blank: the message box selects it so you can type over it.

There are four ways to use a prompt:

- **Start with a prompt** on a project page, or **New chat** on a project card, opens a new chat with the prompt waiting in the message box. Adjust it, then press Enter.
- **Type `/`** in an empty message box, like `/bug` or `/readme`.
  - `Tab` inserts the highlighted prompt. `↑` and `↓` choose another, and then `Enter` inserts it.
  - `Enter` on its own sends what you typed, so Claude Code's own commands like `/compact` still work.
- **Prompts** under the message box lists them all.
- **`Ctrl+K`:** type a prompt and a project, like "readme website".

To change them, choose **Edit prompts…** from any of those menus. You can rename, rewrite, add or remove prompts, and choose whether each runs in Claude, Codex or Gemini.

- **Add a starter set** adds a ready-made set to yours. **Interactive fiction and games** has a balance pass, playtest and review, patch notes, new NPC, new story start, lore check, faction reputation tiers and key art.
- **Restore the starter prompts** puts the originals back.
- **Export…** saves your prompts as a file to give to someone; **Import…** adds the prompts from such a file to yours (one with the same name as one of yours is skipped).
- Closing the editor with unsaved changes (Esc, ✕ or a click outside it) asks first.

A new chat opens on its project: its banner, its name, and your prompts one click away.

## Routines

Routines are chats that start on their own. Open **Routines** in the sidebar, then **New routine** or **From a template**.

- **On a schedule:** every day at a time, weekdays, every few hours or minutes, or a cron line (`0 9 * * 1-5` is 9:00 AM on weekdays).
- **When something new turns up:**
  - **A Slack channel:** each new top-level post starts a run (replies in threads don't). Give it the channel's ID (`C0123ABCD`, at the bottom of the channel's About) and a Slack app's bot token with `channels:history` (plus `groups:history` for a private channel, and `channels:read` if you want the channel's name shown). Invite the app to the channel. The token goes into the macOS Keychain (item “Session Switcher”, account `slack`), never into a file. To add it from a terminal instead: `security add-generic-password -U -s "Session Switcher" -a slack -w` (it asks for the token).
  - **A command's output:** runs a command in the routine's folder every few minutes, and each new line starts a run. It covers a Discord bot, a CLI or a database query you already have. A line can be JSON, like `{"id": "123", "text": "…", "link": "https://…"}`; otherwise the line is the text, and its first web address is the link.
  - An optional filter keeps only items that mention a word, or match a `/pattern/`.
  - The first look only notes what's already there, so turning a watcher on doesn't start a chat for every old post. Items are remembered by id, so nothing runs twice. A watcher starts at most six chats an hour; the rest wait their turn.
- Each routine has a folder, an account (any Claude or Codex account, including Ollama, or Gemini), the model and effort its runs start on (as last time, **Quick**, **Balanced**, **Deep** or **Max**, or any model the assistant has; a preset is saved as the model and effort it stands for), a prompt (or a saved prompt; `{project}` and `{date}` work), a permission mode, and whether each run starts a new chat or continues one chat.
- Runs happen in the app's own chat window, so they show under **At work** and **Awaiting you** like any chat. A watcher's run gets the new item's text and link in its first message.
- Each routine keeps a history: when it ran, how it went, the last thing the chat said, and **Open chat**.
- A run that was due while the Mac slept or the app was closed runs once when it's back, not once for every time it missed.
- Before each run it checks the account's usage. If the five-hour window is more used than the routine allows (90% unless you change it), or the week is used up, it waits until the window resets and says so in the history.
- Routines never post anywhere. Slack is only read, and every run is told to write any reply as a draft for you to send. Keep routines on **Ask before acting** if a chat has tools that could send messages.
- Routines are kept in `routines.json`. Other code can make one through `POST /api/routines`.
**Project crests:** choose **Project crest…** in a project page's **⋯** menu (on the page itself in Imperial and Rebel) or its right-click menu. Pick an existing picture, or edit the art direction under **Make a crest with Codex** and choose **Review prompt in Codex**. The prompt waits in the chat for you to send it. When Codex saves that image, it becomes the project's crest across the sidebar, project cards and chat header; existing artwork and the wide banner stay intact. Choosing **Use automatic crest** restores automatic selection. Named crests, emblems and logos in the project are recognised, including small icons. Generation needs image tools in your Codex session.

## Handing it to someone else

Session Switcher has nothing personal built in, so you can give it to anyone:

1. In **Setup**, click **Make a copy to share**.
   - It saves a zip on your Desktop with the app only.
   - None of your accounts, sign-ins, chats, chat names, projects or banners go in it.
   - Tick **Include my prompts** if you want them to start with yours.
   - If you've built the Android app, it's included as `SessionSwitcher.apk`.
2. Send them the zip. They unzip it, double-click **Claude Switcher.vbs**, and follow **First-time account setup** above with their own accounts.

### On GitHub

The repository is safe to publish as it is. Everything personal the app writes (`accounts.json`, `history.json`, `chat-names.json`, `projects.json`, `banners.json`, `prompts.json`, `chat-prefs.json`, `devices.json`, `tasks.json`, `races.json`, `open-chats.json`, `reopen.json`, `switcher.log`) is listed in `.gitignore`, so it can't be committed by accident. Co-workers clone the repository, double-click **Claude Switcher.vbs**, and set up their own accounts. To give them the Android app too, attach `SessionSwitcher.apk` to a GitHub Release, or let the Actions workflow build it.

Sign-ins never live in the app's folder. Each Claude account signs in through its own folder in your user profile: `.claude`, or `.claude-<name>` for extra accounts. Codex uses `.codex`. So even a plain copy of the app's folder carries no sign-ins. The zip is still the tidy way, because it also leaves out your account list, settings and history.

## Working with pull requests

Open **Your work** to see your PRs, PRs assigned to you or requested for your review, and PRs linked to your assigned issues. Use **Open PR** to inspect a specific GitHub URL. The app reads GitHub through the active `gh` account on this computer.

- **Checks** identifies the revision behind the results. GitHub can evaluate a test merge commit combining the head and base branches. The inspector shows that commit when it has reported checks. Required, optional, and unclassified checks have their own groups. [How GitHub decides which commit must pass](https://docs.github.com/en/pull-requests/how-tos/merge-and-close-pull-requests/troubleshooting-required-status-checks)
- **Reviews and feedback** show GitHub’s review decision, outstanding review requests, conversation comments, and unresolved code threads. Mergeability and queue status come from GitHub separately. [GitHub’s pull request fields](https://docs.github.com/en/graphql/reference/pulls#pullrequest)
- **Refresh** reads the selected PR again. Partial results and failed refreshes are labeled. Open the GitHub link for longer discussions or file lists beyond the displayed limit. File pages are tied to the head and base revisions so a push during review prompts a refresh.
- **Chat links** distinguish work started from that PR from a possible match on its branch. The journal attaches local review results to the commit that was reviewed. To follow an agent while it works, open its chat and choose **Keep in focus**.

## The chat window

Click **Open** on any chat, or **New chat** in a folder. The chat runs in Session Switcher's own window, as the account you picked. The project's name above the chat's title goes to the project's page.

- **In focus** stays at the top of the chat list. **Active now** shows the remaining open chats. `Alt+↑` and `Alt+↓` move between open chats in both groups.
  - **Drag** a chat up or down to put the list in your order (or `Alt+Shift+↑` / `Alt+Shift+↓` for the chat you're in). The order is remembered.
  - **Right-click → Pin to the sidebar** keeps a chat at the top of the list, under **Pinned**, even after it stops; click it to open it again.
  - **Right-click → Close** takes a chat off the list. One running here stops (open it again and it picks up where it left off; it asks first if the chat is mid-reply). One in a terminal or another app keeps running there, and comes back to the list if it does something new. Closing the chat you're in moves you to the next one.
- **The conversation:**
  - Replies are formatted, with tables and copyable code.
  - Tool steps are compact rows that open to show the command, the edit or the output. Once a reply is done, its steps fold into one line ("Edited songs.lua · ran 2 commands · looked at 4 files"); click it to see them.
  - **What each reply changed** (in a git project): a bar under the reply, like "Changed 3 files".
    - **See the changes** shows them, file by file.
    - **Undo** puts those files back as they were before that reply. A file that's changed since is left alone, and it tells you which. Whoever made the changes hears about the undo with your next message, so it doesn't build on them.
  - These bars, Undo, and review results are kept on the PC (`chat-extras/`, one small file per conversation), so after a restart, an update or an idle stop they're back under the replies they came from, and Undo still works.
  - **Pictures** show under the reply they belong to, not folded inside its steps: the ones it looked at, the ones it made or changed (a screenshot it took, say), and the ones it mentions by path. One shows large; several make a grid. `![caption](path)` in a reply shows the picture itself. Click any picture for the viewer: `←` `→` (or swipe) steps through every picture in the chat, a click zooms to actual size, and it can **Open**, **Show in folder**, **Copy** or **Attach to my message**.
  - Under each reply: **Branch from here** (Claude's replies) starts a new chat with everything up to the end of that reply, leaving this one as it is; **Branch and rewind the files** also puts back what the later replies changed. **Do this later** turns the next steps a reply mentions into tasks: it offers the reply's own list of next steps to tick (or what you selected in it), plus anything you add, for Claude or Codex, **when there's room**, **tonight**, **tomorrow morning** or at a time. Each starts later as its own chat in the project, knowing this chat's latest messages, so this chat stays on track; the reply then says what's queued from it.
  - Artifacts appear as cards.
  - **Attach** (or paste or drop) any file:
    - Pictures go straight into the message, as before.
    - Videos, PDFs, sound files and documents (up to 2 GB) are saved in the project folder under `attachments/<date>/`, and the message tells Claude or Codex where they are, so they can open them. Claude and Codex can't watch a video directly, but they can work with the file, for example with a tool like ffmpeg.
    - In the conversation, videos and sound play right in the message, and other files show as cards that open in the viewer.
  - The file viewer plays videos and sound, and shows PDFs.
  - Notices are slim banners.
- **@ mentions:** type `@` and a few letters in the message box to pick a file from the project. It goes in as its path, so Claude or Codex reads exactly that file. The same list shows **your other chats** that match: pick one (`@chat[…]`) and its latest messages go along with your message, as a fold-out.
- **Side questions:** `/btw …` (or **⋯ → Ask a side question**) asks something quick in a small card beside the chat. A separate chat that can only look answers it, told this chat's latest messages, so the chat itself isn't derailed. **Put it in my message** brings the answer in; closing the card sets it aside under Done.
- **Run the project:** **⋯ → Run the project** (or `Ctrl+K`) starts its dev server or start script (package.json's `dev`, `start` or `serve`, or a command you set) at the top of the side panel: its output, **Open** for the address it serves on, **Stop**, **Restart**, and **Show Claude the output** when something goes wrong. Quitting the app stops it.
- **How full the chat is:** each pill under the message box has a thin meter, and the ledger says how full (for example "62% full · 98k of 160k tokens"). Near the end, the chat suggests **Summarize now**: a chat that's full summarizes itself, maybe in the middle of a task, so summarizing between tasks keeps what matters. **⋯** has **Summarize the conversation now** any time.
- **Never stuck on a limit:** if the account runs out of usage in the middle of a chat, the chat offers **Continue as** another of your accounts (the same conversation), **Hand it to Codex** (Codex is caught up on the conversation first), or **Tell me when it's back**. A new chat skips an account that's out and offers one with room.
- **Permission requests:** a card above the message box with **Allow**, **Always allow** and **Deny**. Claude's multiple-choice questions show as clickable options.
- **Links to files:** file names Claude mentions, like `PATCH-NOTES.md` or `fb5-playtest/`, are clickable.
  - They open in a viewer inside the app, with the full path, **Copy markdown**, **Copy path** and **Show in folder**.
  - Markdown shows formatted, or switch to **Markdown** to see the source.
  - Folders can be browsed.
- **The ledger (right):** what this chat produced:
  - artifacts
  - files it pointed to
  - files it changed, with **See everything it changed**: all of it in one place, its partners' work too, as those files stand now
  - its task list
  - the commands it ran
  - the account's usage
  - Hide or show the ledger with the button at the top right of the chat.
- **Controls:**
  - The selector in the header sets what Claude may do without asking.
  - **Stop**, or **Esc twice**, interrupts Claude. The first Esc only shows "Esc again stops Claude" under the message box, so a stray key never cuts a reply short. You can type while it works to queue your next message.
  - **Idle chats:** a chat nobody has open, whose reply finished half an hour ago, is stopped to free its process (its conversation is kept, and it starts again with your next message). Not while Claude has work running in the background (a build, tests, a helper): the header says **Working in the background**, the hub keeps it under **At work**, and Claude carries on with the result when it's done. A restart or update waits for that work too, or says it would end it.
  - **Side by side:** the ◫ in the header, **Open beside this chat** in a chat's right-click menu, or `Ctrl`+click in the list puts another chat beside this one in the same window, the whole chat with its own message box. A window at least 1,900 wide has room for two beside it. Drag the divider, or use the arrow keys on it. It stays while you go back to the hub.
  - **Your site beside the chat:** **See it beside the chat** on a `.html` file (nothing to start: its folder is served on this computer, only to this window), in **Run the project**, or **Open beside this chat** on a `localhost` link, keeps the site you're building in view: with its address, **Reload**, and a **Phone** width. It reloads when a reply changes something. Only addresses on this computer open there.
  - **Open in a new window** (in **⋯** and the chat's right-click menu) puts a chat in a window of its own.
  - **Save as a web page** makes one `.html` file of the conversation, formatted and readable anywhere, with nothing else needed.
  - **⋯** holds everything the chat's right-click menu has, plus **Move to a terminal** (continues the chat in a terminal as the same account) and **Stop this chat**, which asks first only if Claude is in the middle of a reply.
  - The **Claude** and **Codex** pills open the model picker. It works from the keyboard too: the arrows move, Enter picks, Esc closes.

Behind the scenes this is Claude Code itself, run in its official streaming mode, so your settings, CLAUDE.md, skills, MCP servers and hooks all apply. A few things exist only in the terminal interface, like `/login` or interactive `/rewind`; use **Resume in a terminal** for those.

### Watching chats that run elsewhere

Chats running in a terminal, or recently used in the desktop app, also appear on the hub. Click one to **watch it live**: you can read along as it works, but you reply in its own window. Its menus offer **Watch it live** first, since opening it in two places at once can mix up its history.

**Open a copy here** branches the chat so you can continue it in the app without touching the original. It asks first: a copy is a second chat with the same history, working alongside the first (in the same files), and it's named “(copy)” everywhere so it can't be mistaken for the original.

**Finishing from before the restart:** if Session Switcher was closed without stopping its chats (an installer run by hand, a crash, Task Manager), they carry on by themselves. The app finds those that were open in its window, shows each as *finishing from before the restart* (read along live; no copy needed), and once one has finished what it was doing (its conversation and its helpers' files quiet for a minute and a half), it stops it and opens that same chat here again, where it was.

### Another account, the same conversation

**Carry on as…**, in a chat's **⋯** menu, moves a Claude chat to your other account, the one with more left, as the same conversation: it stops here and resumes as that one. It lists your signed-in accounts that have room, with how much, once its reply has finished.

### Names

A chat goes by its first words until it has a name, and a first message is rarely one. After a chat's first reply, Claude's smallest model gives it a short name (one small question, with no tools and nothing kept), so your lists say what each is about. A name you've given a chat is never changed. Setup → Preferences turns this off, and **Name them** there does the same for your older chats, the latest forty at a time.

### Done, and tidying up

**Mark done** (a chat's right-click menu, or the chat's **⋯**) takes it off every list; it waits under **Done** at the bottom of its project's chats, and comes back by itself if it's used again (**Not done** brings it back by hand). Setup → Preferences → **Tidy up** can do it for you: chats with nothing new for 3 days, a week, two weeks or a month count as done.

### Headless runs

Chats a script or another agent starts and runs without anyone typing in them (`claude -p`, the Claude Agent SDK, `codex exec`), like a pipeline of review runs, are kept out of the everyday lists: Recent, Active now, your projects' chats, the hub and the welcome-back card. A run that finishes isn't "your turn" and doesn't notify you; one that needs your OK still does.

- **Headless runs** in the sidebar shows the ones working or needing you first, then the latest. Like the other sections, it can be moved or hidden.
- **The Headless runs page** (from the sidebar, or `Ctrl+K` → Headless runs) lists every one, the ones working on top. Narrow it with the filter (names and first words) or by folder, tick several (or **Select all shown**), then **Mark done**, **Move to group…** (a new group takes them all) or **Back with my chats**. With one ticked, **Open** opens it.
- Each project keeps its own runs folded away under its chats, like Done. `Ctrl+K` finds them too, marked *Headless run*.
- **How it tells:** Claude Code writes how each chat was started (`sdk-cli` for `claude -p`, `sdk-ts` or `sdk-py` for the Agent SDK), but Session Switcher's own chats say `sdk-cli` too. So the app remembers which chats it started itself, and a chat it first heard of when you opened it here stays a run. Codex marks `codex exec` threads itself. When the app has no record of a chat, it goes by when: one used since its oldest record was never opened here, and one from before then stays with your chats (its record may simply be gone). Runs from before 6.16 that you'd already opened here stay with your chats too.
- Sorted wrongly? Right-click any chat: **Move to Headless runs** or **Back with my chats**. Chats you type in another app built on the Agent SDK count as runs; move them back the same way.
- Imperial and Rebel keep their sidebar and pages as they are, with runs among your chats.
- The Commander sees which chats are runs (`headless: true`), and doesn't count a finished one as waiting on you.
- **Setup → Preferences → Keep headless runs on their own list** turns all of this off.

## Codex (OpenAI)

If you have Codex, the OpenAI coding agent, and a ChatGPT plan, Session Switcher works with it the same way:

- **Sign in:** on the hub's **Codex** card, click **Sign in with ChatGPT**. A small window shows the sign-in address (always OpenAI's, `auth.openai.com`), with:
  - **Open the ChatGPT sign-in page**, or **Copy link** for a private window if your browser is signed in to a different ChatGPT account.
  - **Use a code instead**: enter a short code on OpenAI's site from any browser or device.
  - The window closes by itself once Codex is signed in.
  - Not installed yet? The card's **Install Codex** button installs it (it needs Node.js, which you already have).
- **Your Codex chats** have their own section in the sidebar, below **Claude Code**. Codex is marked in blue everywhere (its dot, tags and dial), so you can tell it apart from Claude at a glance. Each folder appears in whichever sections have chats in it. **Recent chats** has All / Claude Code / Codex tabs, and Codex rows carry a **Codex** tag everywhere. Chats you started with the Codex CLI in a terminal are included.
- **Open** runs the chat in Session Switcher's window, just like a Claude chat:
  - Replies stream in, steps are shown, and approvals and questions appear as cards.
  - **Pictures Codex makes appear in the chat as it makes them.** Each has **Open**, **Show in folder** and **Copy path**, and they're listed in the ledger under **Images it made**.
  - The mode selector offers Codex's own modes: **Ask before acting**, **Agent**, **Read only** and **Full access**.
- **New Codex chat** is on the Codex card (pick a folder), on every folder page, and in `Ctrl+K` (type “codex” and a folder name). The **⋯** menu can also resume a Codex chat in a terminal (`codex resume`), open a copy, rename it, or copy the command.
- **Usage:** the Codex card has the same dial: the 5-hour window, the week, and any separate limits, like images.

Turn Codex off, or set the path to it, in Setup.

### More Codex accounts, and Ollama

Codex works with more than one ChatGPT account, and with Ollama:

- **Add another Codex account:** the Codex card's **⋯** menu. Give it a name, then sign in with that ChatGPT account. If your browser is signed in to a different ChatGPT account, switch accounts there first or copy the link into a private window.
- **Add Ollama:** the same menu. Codex then runs through the Ollama app on this computer, with cloud models from your ollama.com account, the way `ollama launch codex` does. It needs the Ollama app running (or `ollama serve`) and `ollama signin`; it has no ChatGPT sign-in. Its card shows your ollama.com plan and cloud models; ollama.com shows its usage limits.
- **Which one new Codex chats use:** the top bar's account list has a row for each. Click one, or use any button on its card, and new Codex chats open as it (its card says **new Codex chats**). A chat you reopen continues as the account that last opened it.
- **One chat list:** every Codex account sees the same chats, history, settings and skills. Each extra account has its own folder, `~/.codex-<name>`, holding only its sign-in and what a running Codex keeps for itself; everything else links to `~/.codex`. Removing an account keeps that folder, so adding it again later keeps its sign-in.
- Each account has its own usage dial, in a Codex shade of its own.
- The Ollama account's settings are a copy of `~/.codex/ollama-launch.config.toml` (what `ollama launch codex` writes), in `~/.codex-ollama/config.toml`. Edit that copy to change its default model, or delete it and Session Switcher makes a fresh copy the next time it starts Codex for Ollama.

## Full access for every agent

One switch gives Claude, Codex, Gemini and Cursor full access together, so none of them stops to ask: the **Full access** switch at the foot of the sidebar (in the top bar in the classic look), **Setup → Full access for every agent**, or Ctrl+K: "full access".

- **On:** every open chat that asks first switches to its assistant's own full access straight away (Skip all checks, Full access), and any approvals already waiting are allowed. New chats, partners, queued tasks, routines and subagents start that way. A request for approval that still comes (an MCP tool, say) is allowed as it shows.
- **Off:** the chats it switched go back to the mode they had. New chats follow each assistant's default again. A mode you pick by hand in a chat while it's on stays.
- **What it leaves alone:** chats in **Plan**, **Read only** or **Ask**, Companion's chats, and reading-only subagents. Their mode is about what they're for, not about asking. A question a chat asks you, or a plan for you to approve, still waits for you.
- The first time you turn it on, it says once what that means: every agent can read, change and delete files anywhere on your computer and run any command without asking.

## Voice control

Talk to your agents, on your own computer: **Setup → Voice**. Speech recognition, the optional wake word and the optional talking voice run on your computer's processor (no graphics card needed); no audio leaves it and none is saved. Windows and Mac.

- Download **Voice Essentials** (about 480 MB) or the **Complete Voice Pack** (about 800 MB, with the wake word and talk-back) from Setup → Voice. Nothing downloads until you choose; off, it uses nothing.
- Hold **Alt+`** (Control+` on a Mac) to talk from any app, or press **Alt+Shift+`** to start listening without holding. Both keys can be changed.
- Say a command ("new Gemini chat in my project to …", "switch to …", "allow", "deny", "what needs me", "stop"), or just talk to the open chat.
- **Setup → Voice → Pause before finishing** lets you take a breath in the middle of a command. Tap-to-Toggle and wake-word commands wait for about three seconds of silence by default. Choose 1.5, 3, 5 or 8 seconds, or **Done only** to finish by hand. **Done** or a second tap finishes early. Esc discards the recording. Push-to-talk still finishes when you release the key.
- During a dictation countdown, tap the mic to keep talking or edit the words to stop the send. **Send** submits right away. For longer notes, choose **Put in message box** under **Dictation send mode** to review the text before sending. This setting only applies to dictation. Spoken commands can start work when you finish.
- A recording stops after 110 seconds. At that limit, Switcher skips command execution and leaves the transcript for review in the original message box. If you moved away or there’s no box, you can copy the full note from a dialog. If speech detection loses audio, choose **Done** to transcribe the whole recording.
- Optional: a wake word of your own ("Hey Switcher, open my work" in one go, or the wake word, a pause, then the command), conversation mode (the mic opens again after each reply), and spoken confirmations, alerts or reply summaries.

## Gemini (Google)

Gemini chats, including **Gemini 4 Argon**, sit next to Claude and Codex, on your Google AI plan (Pro or Ultra; Argon in Antigravity needs Ultra for now). They run through Google's **Antigravity CLI** (`agy`), signed in with your Google account; Session Switcher never sees your password.

1. Setup → **Gemini** → **Use Gemini too**.
2. Not installed yet? **Install the Antigravity CLI** (a terminal runs Google's installer). Then **Sign in** (a terminal opens Antigravity; sign in in the browser, then type `/quit`). **Check again** shows it's signed in, and whether Gemini 4 Argon is offered on your plan.
3. On a project, **New Gemini chat** (or Ctrl+K: "gemini chat in starfall to write the lore book").

Gemini's chats have their own group in the side list, in violet, and open with their history (Antigravity keeps each conversation in `~/.gemini/antigravity-cli`). Pick the model with the model pill: Argon Low, Medium or High, Flash, and the rest your plan offers.

Each Gemini chat runs as a **live session** with Antigravity. When it wants to run a command, it stops and asks you with the same Allow / Always / Deny card as Claude's, and the reply carries on once you answer. **Always** gives the chat Full access, and in **Full access** it never asks. It also gets the app's own browser, so it can open and read pages beside the chat, and pictures you attach go straight to it. If a live session gives you trouble, Setup → Gemini → **How Gemini runs** → **Headless runs** goes back to the older way, described below, for new and reopened chats.

What's different from Claude and Codex, because of what the Antigravity CLI allows another app to do:

- **Modes:** **Plan only** changes nothing; **Edit files** lets it change files. In both it may read any file and web page (Antigravity's own default does too), so another agent's files, AppData and `~/.gemini` are all readable. A command it wants to run, or anything else Antigravity refuses, becomes an approval card once its reply ends in headless runs (they can't pause mid-reply to ask; a live session asks as it goes): **Allow** lets it (Gemini is told it may, and carries on), **Always** switches the chat to Full access; **Full access** runs commands without asking.
- **Where new Gemini chats start:** Setup → **New Gemini chats start in**. Until you choose, it's Full access when new Claude chats start in Skip all checks, and Edit files otherwise.
- **Pictures:** in headless runs, one you attach or paste is saved to a temp folder and Gemini reads it from there (it's told where), so it can describe, compare or work from it.
- **Stop** ends the reply; your next message carries on with the same conversation.
- **In the crew:** Gemini can join a Claude or Codex chat (or have them join its own), race or split the work with either, take queued tasks, and run routines. The Commander reads and nudges Gemini chats, and side chats, sub-sessions and renaming work for them too. See [Claude, Codex and Gemini in one chat](#claude-codex-and-gemini-in-one-chat).
- **Rules and tools:** in a project it reads `AGENTS.md` (and a `GEMINI.md`, if there is one), so what you save in **Rules and tools** reaches it. For every project it has its own `~/.gemini/GEMINI.md`, and its tools show beside the others'.
- **Its usage isn't shown here:** Antigravity's `/usage` shows your plan's limits.

## OpenClaw agents

If [OpenClaw](https://openclaw.ai) is installed, its agents' sessions (Discord channels, cron runs, subagents, voice rooms and direct chats) are listed with your other chats:

- **Where they show up:** in an **OpenClaw** group in the sidebar, and inside the project that is the agent's workspace (from `~/.openclaw/openclaw.json`). Each one is tagged with its agent's name. Sessions of an agent without a workspace folder are left out.
- **Reading one:** **Read** opens the chat window on it: your messages and the agent's replies, and a message box. A session that's running keeps updating by itself, and what you send there becomes the session's next turn (it carries on in OpenClaw either way). Deleting isn't here: the ⋯ menu can archive a session in OpenClaw, which only files it away.
- **Where it comes from:** the list from `openclaw sessions --json --all-agents`, refreshed every 30 seconds while the app is open; a transcript from the agent's own session store, opened read-only for each read. Reading transcripts needs Node.js 22.13 or newer (compressed messages need 22.15 or newer).
- **A running session:** rows show a **Live now** tag while the session is active (from the same list), and the read view follows along on its own, so you can read a conversation as it happens without touching it.
- **Following up:** the read view's message box sends your words as the session's next turn (`openclaw agent --session-key … --message-file …`), one at a time, and the session's own reply shows up in the feed right after yours. The turn and the reply are recorded in the session's transcript, so they read the same everywhere; nothing extra is delivered to any channel.
- **What they're about:** rows are named from the session's own conversation (the channel's name, or how the conversation started — a cron session by the cron task, a voice turn by what was actually said), and the row shows the same under it. Kept in `openclaw-titles.json` so they stay right between runs.
- **Archive:** the ⋯ menu on an OpenClaw row can **Archive in OpenClaw**, which runs `openclaw sessions archive` for that session after a confirming dialog. What's archived keeps its transcript; nothing is deleted here or there.
- **Without OpenClaw** nothing changes: the list is empty, and the app checks for it again every ten minutes.

## Claude, Codex and Gemini in one chat

Claude, Codex and Gemini work in the same chat, any way round: bring Codex into a Claude chat (to make images for a project while Claude does the main work, say), Gemini too (for a draft or a second opinion), or Claude into a Codex chat. One window, one conversation, all of them reading each other.

- **The crew, under the message box:** a pill for the chat's own assistant and one for each other assistant you've set up. Each shows its model and effort, and a live dot while it works (crimson for Claude, blue for Codex, violet for Gemini).
  - Click a pill, or press `Ctrl+.` (it steps through them, then Together), to choose who your next message goes to. The box takes that one's color. One that isn't in the chat yet joins with your first message to it, caught up on everything so far.
  - Or start a message with `@codex`, `@gemini` or `@claude` to send just that one message.
  - The partner's pill shows what it may do (Codex's **Agent**, **Read only**…), changed from its menu, and how much room its account has left once that's low.
- **One feed:** the partner's replies appear in the same conversation, under its own name and color. Messages you sent it are tagged **to Codex** (or **to Claude**). Pictures Codex makes appear as it makes them.
- **They read each other:** before each message one of them gets, the app catches it up on what it hasn't seen: what the other one said and did (which files it changed, how many commands it ran), and what you said to the other. In the feed that's a small fold-out ("Codex was caught up on 3 messages"), not text you wrote. So you can ask Claude for a plan, switch to Codex and say "do the second part", and Codex knows what that is.
  - The app works this out on the PC from the two conversations themselves, from the moment each one last caught up, so it's the same in every window and on your phone, and survives a reload or a restart. Nothing is told twice; a long stretch keeps the newest messages and says how many earlier ones it left out.
  - Files you undo from a reply are mentioned to that one with your next message, and to the other one too (it may have built on them).
- **Together: pick who, in what order.** The **Together ▾** button at the end of the crew opens a short list of everyone: tick the ones who should take your next message (two or all three, and the chat's own assistant can sit out, say Gemini then Codex in a Claude chat). They answer in the order you tick them; **↑** moves one earlier. Then choose how:
  - **Take turns:** the first one answers; then the next picks the same message up, already knowing the answers before it, and builds on them (checks, adds what's missing, does its part) instead of starting over. Your message reads "to Gemini, then Codex", the next one's pill says **up next** while it waits, and the feed marks where it **takes it from here**. They never edit files at the same time. Stopping the one answering skips the rest. Each one uses room on its own account.
  - **At the same time:** all of them start on your message at once, each on its own part, so Claude can write the code while Codex makes the images. Say who does what ("Claude: the save system. Codex: the menu icons."); each is told the others are working in parallel, to do only its part and not to edit their files. Your message reads "to Claude & Codex · at the same time", and afterwards each one hears what the others did.
  - **Plan first:** the first one drafts a plan (no changes yet), the second checks it, and a card asks who builds it: either one, or both in turn.
  - **Write to …** sends to them; their pills light, and the button says who and in what order. Clicking one pill writes to just that one again (or **Back to Claude only**). The last group you picked is where the list starts next time.
  - `@all` sends one message to everyone in turn, and `/plan` plans first with the group you picked.
- **Leave them to it:** **Keep it working until…**, in the chat's **⋯** menu, keeps a whole crew going until a time you choose, each told to carry on when it's quiet and caught up on the others. See [Keep it working](#keep-it-working-until-a-time-you-choose).
- **New chats start in Auto (Claude) and Full access (Codex)** unless a chat or project remembers another mode; change it in Setup → **New Claude chats start in** / **New Codex chats start in**.
- **The partner follows the chat's mode:** what you let Claude do without asking carries over to Codex (Auto or Bypass is Codex's Full access, Accept edits is Agent, Plan is Read only), when the partner starts and whenever you change it, so Codex doesn't ask about every step. Ask before acting leaves Codex's own choice alone.
- **Review big changes by itself:** with Setup → Codex → **Review big changes by itself** on, after Claude changes forty lines or more in one reply, Codex reviews them and the findings come back as a card.
- **One chat per project:** starting a Codex chat in a project where a Claude chat is open (or the other way round) offers to add it to that chat instead, so the work stays in one place. **Start a separate chat** is still there if you want one.
  - A partner's own conversation lives inside its chat: it isn't listed as a chat of its own, the chat's row says **with Codex**, and opening it (from search, a notification or a card) opens the chat it belongs to.
  - On the hub and in the chat window's list, a chat reads as at work while its partner works, and as needing you when its partner does ("Codex: Needs your OK").
- **Always there:** one partner of each kind per chat, never two processes on one conversation (a partner left running is picked up again, not started twice). It resumes its earlier conversation even before Codex's own list has caught up; if that conversation can't be picked up, it starts a new one, caught up on the chat, and says so. A partner never outlives its chat.
- **Codex reviews Claude's work:** **Review with Codex** on a Claude reply (or **⋯** → **Have Codex review the changes**) has Codex look over the changes, read-only.
  - The findings appear as a card, each with its priority, file and lines. **All clear** when there are none.
  - **Ask Claude to fix this** on one finding, or **Fix and recheck until clean**: Claude fixes them all, then Codex reviews again, up to three rounds. **Stop after this** ends it early.
- **Hand-offs:**
  - **Ask Codex** on a reply quotes it to the partner (as Markdown), for example Claude's description of a cover image. **Send to Claude** on the partner's reply quotes it back.
  - **Give to Claude** on a picture Codex made attaches it to your next message to Claude, with where it's saved.
- **It's remembered:** the partners are tied to the chat. Reopen the chat later and each partner's earlier messages appear in place (all of them, with Codex and Gemini both in it), and your next message to it continues the same conversation.
- **Approvals:** each one's approval cards are in its own color and say who's asking ("Codex wants to…"). Esc stops whichever one you're writing to.
- Each partner uses its own sign-in and usage (Codex: your Codex account; Gemini: your Google account; Claude: the account you're working as) and shows in the ledger as **With Codex** or **With Gemini**. **Close** or **Stop this chat** stops all of them.

## Companion

A quick helper for your own questions, over a game or anything else, using the subscriptions you've already connected. It's off until you turn it on in **Setup → Companion**, where its keys can be changed.

- **Alt + Q** (Control + Q on a Mac) brings up a small, flat panel over whatever you're doing, in the installed app. Ask, read the answer, and **Esc** puts you straight back. **Alt + Shift + Q** does the same with a picture of your screen attached, and so does **Look at screen** in the panel. It sees your screen only then.
- **Choose part of the screen.** The arrow beside **Look at screen → Choose a region** lets you drag around an item, error or setting on a frozen picture of the current display. **Enter** confirms the selection; **Esc** cancels. Only the crop is attached, and you review it before sending.
- **Filed by game.** What you ask in a game goes under that game, found from where it's installed or, failing that, from what has the whole screen. Everything else goes in General. Returning later carries on the conversation, including the next day; **+** starts a new one.
- **Recent questions.** Click the game name in the panel to search and reopen earlier conversations, with this game's questions first. Each conversation keeps its own draft and pictures.
- **Game notes.** Beside **Recent questions**, save your build, progress, platform or spoiler preferences. General has **Personal notes**. They go with a conversation's first question, and again whenever you change them, to whichever assistant you use in that group, and can be inspected beside the question they went with. They're also editable on Companion's page. Nothing is remembered automatically; edit or clear the notes whenever you want.
- **Every model, by name.** The model button beside **Look at screen** opens every model of each assistant you're signed in to: Claude's Opus and Fable, Codex's newest GPT-6 models and Gemini's first, with Sonnet, Haiku and the rest under **More models**, and the effort under them. Another of the same assistant's models carries on the same conversation; another assistant opens its own chat in the same group, with what you've written. It starts on Opus at medium effort, and remembers what you choose.
- **Move it, size it, pin it.** Drag its top to move it (it snaps to the edges and remembers each screen), drag its edges to resize it, and the pin keeps the answer on screen with clicks going through to your game.
- **Its page and hub section** show the same chats, with your games and General down the side and the whole chat beside them.
- **What it can do.** Claude's chats here can search the web and read what you show them, and nothing else: no files, no commands, no tools or settings of yours. Codex's run read-only and Gemini's in plan mode. It has no partners, which could do more.

If another program already has its key, Setup says so and offers others, and Companion takes the key by itself if that program lets go. A game in true fullscreen may not show the box, or may capture as black: borderless windowed works.

## Rules and tools

One set of rules for all of them. In a project, Claude Code reads `CLAUDE.md`, and Codex and Gemini both read `AGENTS.md`, so **Rules and tools** writes the rules once and **Save to both** saves both files. Open it from a project's right-click menu, a chat's **⋯**, Setup, or `Ctrl+K`:

- **Rules:** for this project, or for **Every project** (`CLAUDE.md` in your Claude folder, `AGENTS.md` in your Codex folder and, with Gemini on, `GEMINI.md` in `~/.gemini`: **Save to all three**). If the files differ, it says so and you pick which to start from. A project's own `GEMINI.md` is read by Gemini on top of `AGENTS.md`, so it's left alone, and the dialog says it's there.
- **Tools:** each assistant's MCP servers side by side. A server one of them has can be added to the others in one click (**Add to Codex**, **Add to Claude**, **Add to Gemini**).

## Queued tasks

Choose **Queue a task** from the hub, a project's right-click menu or `Ctrl+K`. Pick a project and assistant, then write the prompt for a new chat.

- **As soon as there’s room** waits for an eligible account. When the usage windows have known reset times, the queue shows an estimate. It checks availability again before starting.
- **Not before** sets the earliest start time. A daily, weekday or weekly repeat becomes a routine on the **Routines** page.
- Under **Queued**, **Edit** changes the prompt or time. The project, account, model and source chat stay the same. **Pause** keeps the task on hold through edits and restarts until you choose **Resume**.
- **Start now** skips the scheduled time and still checks the account. You can cancel while the chat is starting. Once the prompt goes out, the chat appears under **At work**.
- If a start fails, **Review & retry** opens the prompt before you queue it again. If Session Switcher closed during delivery, check the chat first. It may already have received the prompt.

Queued tasks start only while Session Switcher is running.

## Keep it working until a time you choose

For the long job you leave running. An assistant finishes a turn and stops, and without you nothing happens until morning. **Keep it working until…**, in a chat's **⋯** menu (or `Ctrl+K`, or **Keep them working…** in the **Together** list), has it told to carry on once it's been quiet for a few minutes, until the time you pick. You can add what it should carry on with, said each time. In a chat with a crew, each is told by itself when it's quiet, so one on a long job doesn't hold up the others (or, if they're taking turns, they go round once they've all finished). Each is caught up on what the others have said and done, so they read each other's work without being asked.

- It leaves alone anything that's working, or needs you: a permission or a question stays with you.
- **Out of usage,** a Claude chat carries on as your account with the most room (Setup's **Carry on when an account runs out** turns that off). With none, it waits for the limit to reset, then carries on. In a crew, the others keep going meanwhile.
- **One that's finished** (it says so), or got nothing done for two check-ins running, is left alone, until someone else gets something done or you write.
- **One that hangs,** saying nothing at all for 40 minutes in the middle of a reply, is stopped and told to carry on, up to three times.
- **It stops** at the time, when nobody has anything left to do, and when you press **Stop**.
- A line over the chat says when it stops and what it's doing, with **Change** and **Turn off**. Its row in the lists says **Until 3:30**.
- A chat that stopped opens again when its next check-in is due, and it carries on after a restart. It runs while Session Switcher is running, and keeps the PC from sleeping meanwhile (the desktop app, unless you've turned that off).
- In the morning, the welcome-back card on the hub says how each one ended.
- **Several at once:** `Ctrl+K` has **Keep every open chat working until…**, and a group's menu has it for its open chats.

Each check-in is a message like any other, so it uses a little of that account's usage. The messages start "From Session Switcher", so an assistant can tell them from you.

The Commander can do this too, if you ask it to ("keep the tavern chat going until morning"), and it can see which chats are being kept at it.

## Race Claude and Codex

Give Claude and Codex the same task and keep the better result. **Race Claude and Codex** is in a project's right-click menu and `Ctrl+K` (it needs a git project and Codex signed in):

1. Each one works in its own copy of the project (a git worktree in your temp folder, with your uncommitted work; ignored folders like `node_modules` aren't copied), so neither touches your project or the other's work.
2. The race's card, under **Races** on the hub, shows what each has changed. **See changes** shows the diff; **Open chat** shows how it got there.
3. **Keep Claude's** or **Keep Codex's** brings that one's changes into your project, all or nothing. **Discard both** throws both away. Either way both copies are deleted.

The dialog also picks Claude's account (or whichever has the most room when the race starts) and each one's model and effort: as last time, **Quick**, **Balanced**, **Deep** or **Max**, or any model it has. Each starts on its own, and keeps them when its chat is opened again from the card.

**Ask a judge** gives both copies' changes to a chat that can only look; it says which to keep (or which files from each) and why, and its verdict is on the card. **Pick files…** keeps file by file: tick what to take from each copy (a file both changed comes from one of them), and they come in together. A race's chats stay reachable after a restart or an idle stop.

**Split the work** (same menus) is the other way round: each one takes its own part of a task (say, Claude fixes the bug while Codex writes the test), each in its own copy, told what the other is doing. **Keep both** brings both parts into your project together, all or nothing. If both changed the same file, nothing changes and the card says which file; keep one of them, or ask one to bring in the other's part.

## Models, effort and modes

- **Switch models any time:** click the highlighted pill under the message box.
  - **Quick picks** at the top set a model and an effort in one tap: **Quick** (Haiku or GPT-6-Luna, low), **Balanced** (Sonnet or GPT-6-Sol, medium), **Deep** (Opus or Codex's default, high) and **Max** (Fable or Codex's default, max). They use whatever models your plan offers.
  - **Claude | Codex** tabs at the top set either one, without leaving the picker.
  - Below are every model that chat's tool offers and an **Effort** row (low to max).
  - The change applies from your next message, without restarting the chat. On a phone, the picker opens as a sheet from the bottom of the screen.
  - Or type `/model sonnet`, `/model opus`, `/model luna` or `/effort high` in the message box and press Enter. Nothing is sent to the chat.
  - Or press `Ctrl+K` in a chat and type a model's name.
- **Remembered:** the mode (what it may do without asking), the model and the effort are remembered:
  - for the chat, so reopening it brings them back
  - as the project's default for new chats, separately for Claude and Codex

  When a chat opens with a remembered mode, a short note says so.
- Claude Code sometimes answers with a different model than the one you picked. For example, in **Plan only** mode it plans with Sonnet even when you picked Haiku. Each reply is labeled with the model that actually wrote it, and the model picker points out the difference.

## Phone access: iPhone and Android

Use Session Switcher from your phone: read your chats, reply to Claude or Codex, approve steps, switch models. Everything still runs on your PC; the phone is a remote.

1. On the PC, open **Setup → Phone access** and turn on **Let my phone use Session Switcher**. Windows may ask to let Node.js through the firewall; allow it on private networks.
2. **Get the app:**
   - **iPhone, no install:** in Safari, open the `http://<your computer>:4788/` address shown in Setup, tap Share → **Add to Home Screen**, and open **Switcher** from the Home Screen. Pair from there, not from Safari: the Home Screen app keeps its own sign-in.
   - **iPhone app:** build `mobile/ios` with Xcode (see `mobile/ios/README.md`), open it, and enter the address shown in Setup.
   - **Android:** on your phone's browser, open the `http://<your PC>:4788/get` address shown in Setup and install `SessionSwitcher.apk`. Android will ask you to allow installs from your browser. Open the app and enter the address shown in Setup.
3. Click **Show a pairing code** in Setup, and type the 8-character code on the phone. The code works once, for 10 minutes.

On the phone:

- **Attach** offers **Photos & videos** (Android's photo picker), **Take a photo**, **Record a video** and **Files**.
- Big photos are shrunk to a sharp JPEG so they reach Claude as a picture. Videos and other files are saved in the project's `attachments` folder.
- Menus and the model picker open as sheets from the bottom of the screen. Back closes whatever is open.
- The **Claude** and **Codex** pills under the message box show each one's model, side by side, so you can see who you're writing to and switch with one tap.
- **Copying works,** even though phone access is plain http, where phones don't let a page use the clipboard: every **Copy** falls back to the browser's own copy command, and if a phone refuses that too, the text opens in a sheet, already selected, to copy by hand.
- A reply's buttons (**Copy**, **Ask Codex**, **Review with Codex**) sit in a row under it, where you finish reading, big enough for a thumb. **Copy** copies the reply as written, in Markdown, so lists, tables and code fences come along.
- **Select all** keeps to what you're in: the code block, else the message. Select all again for the whole conversation; never the buttons and menus around it. Pressing and holding a code block selects all of it.
- On a foldable, the cover screen gets a one-column layout, and the inner screen shows two columns of projects.

To update the phone app, open the same `http://<your PC>:4788/get` page and install again. Your pairing is kept.

How it stays safe:

- Phone access is off until you turn it on. It uses its own port (4788), and the PC's own window keeps using `127.0.0.1` only.
- Only paired phones get in. Each phone gets a long random key; only its hash is stored, in `devices.json`. **Remove** a phone in Setup and its key stops working at once.
- A phone can't quit the app, manage phone access, or open folder pickers on the PC.
- It's plain http on your own network. To use it away from home, install [Tailscale](https://tailscale.com) on both devices; Setup then shows the Tailscale address too, and the connection is encrypted.
- A paired phone can do everything you can do in Session Switcher, including letting Claude run commands on your PC. Pair only your own phones.

### Notifications on your phone

A chat that needs your OK, or one that replies, can notify your phone even when Session Switcher isn't open on it.

**Android:** in the app, open Setup → **Notifications on this phone**. A reply's notification has **Reply** (type an answer right there), and a question with two or three answers shows them as buttons. They come while the phone is on your home Wi-Fi, with **Allow** and **Deny** right on the notification; when you're back on your Wi-Fi, it shows what's waiting. Nothing goes anywhere but your PC. Android shows a small "Watching your chats" notification while it listens (you can collapse it), and may ask to let the app run in the background so notifications arrive while the phone sleeps. The app updates itself: when the PC has a newer version, it offers it.

**iPhone, or a browser:** these use Web Push, which phones only allow on a secure (https) address, so this goes through Tailscale:

1. Install [Tailscale](https://tailscale.com/download) on the PC and the phone, signed in to the same account.
2. On the PC: Setup → **Phone access** → **iPhone, or a browser** → **Set up the secure address**. The first time, Tailscale may ask you to turn on HTTPS for your network; the link is right there. This runs `tailscale serve`, which only your own devices can reach.
3. On the phone, open the `https://…ts.net` address it shows (iPhone: Safari → **Add to Home Screen**) and pair it once.
4. On the phone: Setup → **Notifications on this phone**. On an iPhone, tapping one opens the chat to answer it.

**Windows Firewall:** Setup → Phone access checks that Windows lets the phone in. If it doesn't (the "allow" question was answered Cancel, or your Wi-Fi is set as a public network), **Let my phone in** fixes it with one rule for the phone port, on private networks only (Windows asks for an administrator's OK).

Each phone follows its own alert levels and quiet hours, and can gather replies into one notification every 15 minutes or every hour (**When**, under Replies); needing your OK always comes right away. **Remove** a phone and its notifications stop.

**Home-screen widget (Android):** add **Session Switcher** from the widgets list to see the chats that need you, and tap one to open it.

**Written offline** — If the phone loses contact with the PC, a plain text message waits on the phone and sends when you reconnect. Choose **Outbox** on a waiting message, in Recent chats or from `Ctrl+K`. Pause messages individually, resume, copy the text, or remove a message before it sends. If a chat closed, its message stays in the Outbox for review. The outbox holds 30 messages on this device. When it fills up, the next message stays in the composer. Messages with attachments, linked chats or special delivery options also stay in the composer if you lose the connection.

**Share to Session Switcher:** in any Android app, Share → Session Switcher sends text, a link or pictures to the app. They wait in the open chat's message box (or the one you pick, or a new chat) for a word from you; nothing is sent until you press Send.

To build the app yourself, run `mobile/android/build.cmd` (details in `mobile/android/README.md`). It needs no Android Studio: the first run downloads a JDK and the Android build tools (about 560 MB) into `%LOCALAPPDATA%\SessionSwitcherBuild`. A GitHub Actions workflow (`.github/workflows/android.yml`) builds it in the cloud too.

## Your home PC, from your laptop

Take your laptop away and keep working: on your home PC while it's on, and on the laptop's own copy when it isn't. **It's off until you turn it on**, at both ends, in **Setup → Your home PC**. A computer that does neither is left exactly as it was.

1. **On the PC you leave at home:** turn on **Phone access** (above), and tick **This is my home PC**. That lets a laptop you've paired copy your work from it. It can only be turned on at the PC itself, never from a paired device.
2. **On the laptop:** open **This is my laptop**, press **Find my PC** (it looks on Tailscale; or type the PC's address), and type the pairing code from the PC's **Setup → Phone access**.
3. **Open my home PC in this window** shows the PC's Session Switcher in the laptop's desktop app: every chat, project and account, run on the PC. The title says "your home PC", and the tray icon's menu switches between the PC and the laptop. If the PC stops answering, the window switches to the laptop's own copy by itself and says so.
4. **Copy everything from my PC** brings your projects, your Claude, Codex and Gemini chats and settings, and Session Switcher's own settings to the same folders on the laptop, so it can carry on when the PC is off. **Bring what's changed** fetches only what's new; **Send my work to the PC** takes back what you did on the laptop.

What to know:

- **Sign-ins are never copied.** Sign in to Claude, Codex and Gemini on the laptop once.
- **Nothing is deleted on either side.** A file changed in both places keeps both versions, the laptop's beside the PC's as "name (laptop)".
- **The window works between a Windows PC and a Mac. The copy needs both computers to be the same kind,** and the same user name on both: chats are kept under their folder's full name, so with another user folder the projects come over but the PC's chats won't open on the laptop. It says so before the first copy.
- **Away from home, both computers need [Tailscale](https://tailscale.com)** (signed in to the same account). On your home Wi-Fi the PC's local address works too.
- **On Windows, a drive the laptop doesn't have** (the PC's D:, say) is stood in for by a folder under the same letter, so paths stay the same. If OneDrive would upload the copied projects, it warns first.
- **While This is my home PC is on, any device paired through Phone access can copy** your projects and chats from that PC and put changed files back. Turn it off again in the same place.
- **A home PC left on by itself keeps going:** if its server stops again and again, the app keeps trying instead of showing a box and closing.

## Regular Claude chats

Your claude.ai conversations live on Anthropic's servers, not on this PC, so they can't be listed inside this app.

Instead, every account card has a **claude.ai** button. It opens claude.ai in a window of its own for that account, and that window stays signed in separately from your other accounts. You sign in once per account, then both are always one click away.

The Codex card does the same for **chatgpt.com**.

## Appearance

Open **Setup → Appearance** (or type "appearance", "theme" or "light mode" in `Ctrl+K`):

- **Light or dark:** Dark, Light, or Match device (it follows Windows or Android).
- **Themes:** Crimson (the original), Sapphire, Emerald, Amethyst, Amber, Ocean, Rose and Graphite, plus two space saga themes, Malibu and three anime themes (below). Each has a light and a dark version, and its swatch shows a preview before you pick it. Codex keeps its own color in every theme.
- **Text size** (80–150%): messages, documents and the message box.
- **Fonts:** a pack of 42 free fonts. Pick a ready-made set (Clear, Reading, Easy reading, Editorial, Fantasy, Sci-fi, Glam, Poster, Retro pixel, Loud and wide, Soft and rounded), each card drawn in its own letters, or choose the font for replies and documents, for headings and names, and for code yourself. Reading and code fonts are scaled so their lowercase letters match, which keeps the size you set the same whichever font you pick. **Code ligatures** (`=>` drawn as one arrow) are off until you turn them on. **Fonts and licences** lists every family with its licence. The space saga themes (Imperial and Rebel) always keep their own lettering.
- **Bold text** and **Higher contrast**. Light themes keep small grey text (dates, hints, labels) dark enough to read.
- **Interface size** (80–130%): scales everything at once. On smaller windows the top bar tucks away its smaller labels so nothing overlaps.
- A live preview shows a reply and a message in your choices; **Back to the original look** undoes everything.

Appearance is saved on each device, so your phone and your PC can look different.

### Theme Studio: a world of your own

Open **Setup → Appearance → Theme Studio**, name a world and describe the place you want to work in. Choose its lettering (any of the font sets), then **Review art brief in Codex**. Send the prepared brief in the chat to generate coordinated night and morning paintings and a palette drawn from them. This uses your normal Codex session and its image tools; no separate API key is needed. If image generation is unavailable in that session, the brief asks Codex to explain rather than make a placeholder.

Return to Theme Studio and **Review** the finished draft. Both modes appear beside sample chat text before you choose **Save and use this world**. Small text is adjusted to at least 4.5:1 contrast, and body text to at least 7:1, against page and card surfaces in both modes. Controls keep their familiar wording. Paintings are compressed to WebP, with a 1600 × 1200 maximum, and have no continuous animation; live counts remain readable on a solid panel.

Saved worlds are available to all paired devices, while each device chooses its own theme. A saved theme can be deleted from the Studio; devices using it return to Crimson when they receive the update. Drafts and original paintings stay in `theme-studio/jobs/`, and saved themes in `theme-studio/themes/`, under the app's data folder (`SWITCHER_DATA_DIR` when configured). Both are private, excluded from git and shared app copies, and their images require the app's authenticated route. An art brief opens in its own folder and can be resumed from the Studio.

The sample **Lantern Tide** paintings were made with Codex's built-in image generation; their prompts are in `art/theme-studio-prompts.json`. The full-size sources stay local in `art/src/lantern-tide/`. Screenshots: [`theme-studio-preview.jpg`](docs/themes/theme-studio-preview.jpg), [`theme-studio-hub-dark.jpg`](docs/themes/theme-studio-hub-dark.jpg) and [`theme-studio-phone.jpg`](docs/themes/theme-studio-phone.jpg).

### Space saga themes

Two more themes turn the hub into a command deck. Each has a light and a dark version, and Codex keeps its own color in both.

| Theme | Feel | Lettering | In the hero |
|---|---|---|---|
| **Imperial** | A capital ship's bridge: black glass, white light panels, red signal lamps. Clean and exact. | Michroma titles, Inter for everything else | A wall of light panels over a console: readouts for orders, reports and units engaged, and a row of signal lamps (red needs your OK, white has replied, green is at work) |
| **Rebel** | A hard-worn hangar: scuffed metal, flight-suit orange, squadron stripes, yellow deck lines | Barlow Condensed titles and names, Barlow for reading, Barlow Semi Condensed labels | A targeting computer flying down a trench, with readouts for waiting, in flight and standing by |

Beyond colors, a saga theme brings:

- **Its own lettering, all of it readable:** a display face for titles, a reading face for messages and a label face for the small uppercase labels (monospace in the other themes; code stays monospace). A font set or a font you pick in **Fonts** still wins over the theme's.
- **A display in the hero** that reads the same live counts as the headline. Imperial's needs-you lamps pulse slowly and Rebel's trench scrolls; both hold still when **Animations** is off or your device asks for less motion.
- **Its own panels and markings:** Imperial cards carry a lit edge in red (needs you) or white (at work), with rectangular signal lamps in place of dots. Rebel cards carry squadron stripes, with hazard stripes when a chat needs you. The default theme's ornaments (fleurons, the turning seal, dial numerals, painted project art) are left out, and project pictures are toned to match. Each theme has its own emblem in place of the seal.
- **A few still stars** behind the hub in place of the petals. The petals switch turns them off, and its label changes with the theme.
- **Its own words,** for example "Awaiting you" becomes "Awaiting orders" (Imperial) or "Waiting on you" (Rebel), and "Accounts and usage" becomes "Fleet reserves". Each theme keeps its words in one `copy` map in `theme.js`, keyed by the app's own text, so they're easy to change. The other themes keep the usual words.
- **Short sound cues** in place of the bell when a chat needs you or replies, plus one when you pick the theme. They follow the chime setting.

Screenshots are in [`docs/themes/`](docs/themes/). They use made-up chats and projects, and the chat window is shown in its read-only watch view. The fonts are under the SIL Open Font License (`fonts/OFL.txt`). The sounds are from Kenney's CC0 packs; `sounds/LICENSE-kenney.txt` lists which pack and file each comes from.

### Glam theme: Malibu

Hot pink and pool blue at a beach house in the sun. Made for light mode; in dark mode the same pinks glow on plum at dusk. It's under **Glam** in **Setup → Appearance**.

- **Lettering:** Pacifico, a bubbly retro script, for the logo, the hero and section titles; Nunito, soft and rounded, for reading and everything else.
- **A sunset in the hero** that reads the live counts: a striped sun setting into the sea between two palms, a heart in the sky for each chat waiting on you (gold when it needs your OK, white when it has replied), a twinkle for each chat at work and a pool float for each one lounging. The waves roll, the hearts bob and the twinkles sparkle; all of it holds still when **Animations** is off or your device asks for less motion.
- **Little hearts** in place of status dots; a working chat's heart beats.
- **Sparkles** behind the hub in place of the petals (four-point sparkles and the odd heart, in pink, sunshine and pool blue), shimmering slowly.
- **Pill buttons, stitched cards and pink speech bubbles,** a heart emblem with a sparkle in place of the seal, and a pink-to-peach rule under each section title.
- **Its own words:** "Hello, gorgeous" over the sidebar, "Fresh gossip" for recent chats, "Your looks" for accounts (the current one is "Today's look"), "Who wore it better" for races, and headlines like "Two chats are ready for you, darling."
- **Sweet chimes,** made on the spot rather than played from files: a rising twinkle when a chat needs you, three bright notes when one replies. They follow the chime setting.

Screenshots: [`malibu-hub-light.jpg`](docs/themes/malibu-hub-light.jpg), [`malibu-hub-dark.jpg`](docs/themes/malibu-hub-dark.jpg), [`malibu-chat-light.jpg`](docs/themes/malibu-chat-light.jpg) and [`malibu-phone-light.jpg`](docs/themes/malibu-phone-light.jpg). Its words are in the theme's `copy` map in `theme.js`, its look in the Malibu section of `styles.css`.

### Anime themes: Isekai, High Fantasy and Dungeon

Three worlds from an anime, each with a hand-painted scene in the hub that lights up with your chats. Made for dark mode (each has a light version too), under **Anime** in **Setup → Appearance**.

| Theme | Feel | Lettering | The painted scene in the hero |
|---|---|---|---|
| **Isekai** | Summoned to another world: indigo glass, a cyan magic glow, sakura pink and gold | Tektur for the big words, M PLUS Rounded for everything you read | Floating islands under two moons over a sea of clouds (twilight, or a bright morning in light mode). A crystal floats up for each chat waiting on you (gold when it needs your OK), and the magic circle glows and turns while chats are at work. A **status window**, in the quiet sky beside the island, reads the account you work as: HP is what's left of its five-hour window, MP what's left of its week, its level is how many chats you've had, its class comes from its plan |
| **High Fantasy** | Emerald and gold under a great moon | Cinzel Decorative and Cinzel for headlines and short labels, EB Garamond for titles, names and reading | A citadel on a cliff with snowy peaks behind (moonlight, or dawn in light mode). A window lights for each chat at work and a beacon burns for each one waiting on you (the terrace braziers first, then the outposts down the valley); a dragon crosses the moon now and then |
| **Dungeon** | Torchlit stone deep below: iron, rust and ember light | Pirata One for the big words, Alegreya SC for labels, Alegreya for titles, names and reading | A stone archway into the dark: a torch on the wall catches fire for each chat at work, eyes open in the dark for each one waiting on you (gold when it needs your OK), and a chest sits ready for each one open and idle. It stays dark in light mode too, as a window underground |

Each count in the scene says what it counts ("need you", "working", "idle").

**The paintings** were made by Codex with OpenAI's built-in image generator, one per theme and mode (the Dungeon's stays dark). Fires, lit windows, crystals, eyes and the magic circle are drawn on top of the painting, lined up with what's painted there, so they change with your chats; the painting and those parts scale and crop together, and a phone shows the whole painting. The app uses WebP copies in `art/` (about 600 KB for all five); the prompts Codex used are in `art/painting-prompts.json`, and the full-size originals stay out of the repo (`art/src/`). Until a painting has loaded, the scene is drawn as before.

**Gentle depth:** separate painted foregrounds add clouds, foliage or close stonework. On a mouse-driven desktop the foreground moves a few pixels with the pointer, while the painting and its live lights move together. It settles when the pointer leaves and stays still on touch screens, with reduced motion, or when the hub is hidden. The three transparent WebPs add about 210 KB. Their prompts and the sample project crest's prompt are in `art/identity-depth-prompts.json`; the motion lives in `ui/scene-depth.js`. Missing foreground art leaves the base scene working normally.

Each one also brings:

- **A living sky** behind the hub in place of the petals: mana motes rising (Isekai), fireflies wandering and blinking (High Fantasy) or embers rising (Dungeon).
- **Status dots in its own shape:** glowing diamonds, four-pointed stars that glimmer while a chat works, or little flames that flicker.
- **Its own panels:** system-window corner brackets (Isekai), gilded hairlines (High Fantasy), an iron-bound frame with rivets (Dungeon). The logo becomes a magic circle, a compass star or a keyhole; the circle and the star turn while chats work, and the keyhole glows.
- **Its own words,** for example "Awaiting you" becomes "Awaiting your command", "At your word" or "Answer the dark", and the hub is the "Guild hall", "The great hall" or "Camp".
- **Chimes made on the spot:** a quick bright arpeggio, harp notes, or a low bell, plus a short flourish when you pick the theme. They follow the chime setting.

Everything that moves holds still when **Animations** is off or your device asks for less motion. The display lettering is only for big words: titles, names and labels you read all day are in the theme's reading face, and small print (dates, paths, commands) in a plain face or monospace. Screenshots: [`isekai-hub-dark.jpg`](docs/themes/isekai-hub-dark.jpg), [`isekai-chat-dark.jpg`](docs/themes/isekai-chat-dark.jpg), [`highfantasy-hub-dark.jpg`](docs/themes/highfantasy-hub-dark.jpg), [`highfantasy-chat-dark.jpg`](docs/themes/highfantasy-chat-dark.jpg), [`dungeon-hub-dark.jpg`](docs/themes/dungeon-hub-dark.jpg), [`dungeon-chat-dark.jpg`](docs/themes/dungeon-chat-dark.jpg) and [`anime-phones-dark.jpg`](docs/themes/anime-phones-dark.jpg). Their words are in each theme's `copy` map in `theme.js`, their scenes in `ui/hub.js` and their look in the anime section of `styles.css`.

**In every theme:** while Claude or Codex is writing, a band of light runs along the top of the message box (in Codex's color when only Codex is), and picking a new theme or switching light and dark fades the new look in rather than snapping.

## Alerts

When a chat needs you or replies, Session Switcher can:

- play a soft chime (on by default), except for the chat you're looking at
- show a Windows notification while the window is in the background

Turn these on or off from the **Live** pill at the bottom of the sidebar, or in Setup. The drifting petals can be turned off there too; they stay off if Windows is set to reduce motion.

## Animations

A few things move, to show what changed:

- A project's banner carries over into its page when you open it, and back again.
- The projects rise in the first time you scroll to them.
- The usage dials draw themselves when the hub opens.
- The seal at the top left turns slowly while chats are at work.
- New messages and steps fade in.
- Pictures Codex makes come into focus as they finish.

Turn **Animations** off in Setup to keep everything still. It's also off automatically if Windows is set to reduce motion.

It stays light on the PC: working in another app with Session Switcher beside it, the looping parts (petals, the seal, the pulsing dots) hold still after 15 seconds, without dimming, and move again when you come back. Left alone in front of you, it rests after two minutes; hidden in the tray, it draws nothing. On a laptop running on battery below 40%, they stay still too.

## Shortcuts

| Keys | What it does |
|---|---|
| `Ctrl+K` (or `/` outside a chat) | Jump to any chat, project, document, prompt or action (in a chat, its own actions too), or search inside every message |
| `Ctrl+Enter` in the command menu | Search chat names and messages for the words you typed, even when a command is selected. On a Mac use `⌘+Enter` |
| `N` | New chat, in any project |
| `Alt+1` … `Alt+9` | Open one of your open chats |
| `Alt+0` | Switch back to the previous open chat in this window. Press again to return, or type **Switch back** in the command menu to see which chat will open |
| `/` in the message box | Pick a saved prompt, or in a Claude chat one of Claude Code's own commands: your skills and commands (`~/.claude/skills`, `~/.claude/commands`) and the project's (`.claude/` in its folder). `Tab` types `/name `; add what it takes and send |
| `←` / `→` | Step through a project's pictures in the full-size view |
| `K` · `R` · `U` · `N` · `C` | On a picture: keep it, redo it, take the mark back, add a note, compare it with the same name in another folder |
| `N` · `Ctrl+F` | Reading a file: add a note, find in it |
| `Alt+↑` / `Alt+↓` | Switch between open chats in the chat window |
| `Alt+Shift+↑` / `Alt+Shift+↓` | Move the chat you're in up or down that list |
| `Enter` | Send. Use `Shift+Enter` for a new line |
| `↑` / `↓` | In an empty message box: your earlier messages in this chat |
| `Esc` | Close what's open. While Claude or Codex is replying, press it twice to stop |
| `Ctrl+F` | Find in this chat |
| `End` | Jump to the latest message |
| `?` | Keyboard shortcuts |
| `Ctrl+K`, then "light mode" or a theme name | Switch light/dark or theme |
| `Ctrl+.` | In a Claude chat, switch between writing to Claude and to Codex |
| `@codex` … | Send one message to Codex from a Claude chat |
| `/model <name>` · `/effort <level>` | Switch the chat's model or effort without sending anything |

## Right-click

Right-click almost anything for what you can do with it. Shift+right-click still opens the browser's own menu, and text boxes keep their usual cut, copy and paste.

Menus get out of the way: a click anywhere else closes the menu (without also pressing whatever you clicked), and so do Esc, scrolling and switching windows. With one menu open, a click on another ⋯ or menu button opens that one straight away, and a right-click elsewhere opens the menu for that spot. From the keyboard, the Menu key opens the menu for whatever has focus; the arrows, Home and End move, and typing a letter jumps to the item that starts with it.

- **A chat** (in a list, on a hub card, or pinned in the sidebar): open it, close it (an open chat), open a copy, resume in a terminal, rename, pin to the sidebar, copy its ID or terminal command, show its transcript.
- **A project** (its card, or its name in the sidebar): open it, pin it, continue the latest chat, start a new Claude or Codex chat, start with a prompt, show it in Explorer, browse its files, copy its path.
- **An account card:** sign-in checks, usage, rename, sign out.
- **A picture on the board:** open it, keep or redo it, add a note, copy it or its path, show it in its folder, use it as the banner.
- **Inside a chat:**
  - **A reply:** copy it (as text or Markdown), quote it in your message, or hand it to Codex or Claude. Its own **Copy** button copies the Markdown.
  - **Your message:** copy it, quote it, or **Edit and send again**.
  - **Selected text:** copy, quote, ask the other assistant about it, find it in this chat, or search every chat for it.
  - **Code:** copy it, as Markdown too, or put it in your message.
  - **A picture:** view full size, copy it, give it to Claude, show it in its folder, or use it as the project's banner. In the viewer, **Review on the board** goes to its folder on the project's picture board.
  - **A file name:** open it, show it in its folder, copy its path, or mention it in your message.
  - **A step** (a command, an edit): show its details, copy the command or its output.
  - **The Claude or Codex pill:** quick picks and the model picker.
  - **The chat itself:** find, jump to the latest message, export as Markdown, pin, rename, copy its ID, stop.
- **Ctrl+A** in a chat selects the message (or code block) you clicked in, not the whole window; press it again for the whole conversation.
- **Empty space:** search, new project, light or dark mode, appearance, setup, keyboard shortcuts.

On a phone, a long press does the same on cards, pictures and controls.

## Groups, sub-sessions and the Commander

### Groups

Groups are for chats you're juggling together, Claude and Codex alike.

- **Make one:** click **+** next to **Groups** in the sidebar, or **New group** on the hub.
- **Fill it:** right-click any chat and choose **Move to group…**, or drag a chat (from the sidebar, a list or the hub) onto a group.
- **Tidy it:** right-click a group (or its **⋯** on the hub) to rename it, move it up or down, collapse it, or remove it. Removing a group never touches its chats. Drag one group onto another to put it in that place.
- **See how it's doing:** each group shows how many of its chats are awaiting you (gold) and at work. The hub's **Your groups** lists every group with its chats.
- **Message its open chats:** the same message to each, from the group's menu. A project's menu has the same for the chats open in it, and `Ctrl+K` has **Message several chats** for any you tick, and **Stop what every chat is doing**.

### Sub-sessions

A sub-session is a new chat in the same folder, linked to the chat it came from.

- Right-click a chat (or open its **⋯** menu) and choose **Start a sub-session**. It runs as the same assistant and, for Claude, the same account.
- **Start a sub-session with a brief** fills the new chat's message box with a blank for its task, plus the first chat's latest reply as context. Type over the blank and send.
- Sub-sessions sit under their parent in the sidebar (inside its group, or under **Sub-sessions**) and join the parent's group.
- **Continue in a fresh chat** (the chat window's **⋯** menu), for a chat that's grown long or slow: the chat writes a handoff (the goal, what's done, where it stands, decisions, the files that matter, next steps and what to watch out for), and a new chat opens as a sub-session with that handoff in its message box. Read it, change anything, and send. The request and the handoff stay in the old chat too.
- In a sub-session, the line above the title shows its group and the chat it came from; click that to go back. A chat with sub-sessions shows how many, and clicking that lists them.

### The Commander

The Commander is one chat that keeps an eye on the others. It's at the top of the sidebar.

1. Click **Commander**, pick which Claude account it runs as, and click **Start the Commander**.
2. Ask it things like "What needs me?" or "Nudge anything that's waiting for a simple carry on."

It can:

- list your chats (Claude, Codex and Gemini) with what each is doing (working, needs your OK, has a question, finished its turn, not running), plus their groups and sub-sessions
- read a chat's latest messages
- **nudge** a chat: send it a message. A chat that isn't running is opened in the chat window first. It can't type into a chat running in a terminal.
- start a sub-session from a chat, with a task
- answer a waiting permission request, but only if you turn on **Let it answer permission requests** in its settings (off to start with)

Everything it does shows in the chat it touched: a gold **Commander** note, and its messages are marked **from Commander**. It asks you before each nudge unless you choose **Always allow** on that request. Its settings are in its right-click menu or the chat's **⋯** menu.

It runs in the `commander/` folder inside Session Switcher's folder, with a `CLAUDE.md` that explains its job. Its tools come from `lib/commander-mcp.js`, a small MCP server that only talks to this Session Switcher, on this computer, with the per-launch token. Phones can't use those tools directly.

## Switcher Lite

A second, calmer way into the same app, at `http://127.0.0.1:4777/lite` (on a paired phone too, at the phone address plus `/lite`). Same chats, accounts and sign-in; **Full app** in its sidebar goes back.

- **Now:** what needs you and what's running, with Allow / Deny and quick replies, Triage (one chat at a time), upcoming routines, your plans and the Commander's box.
- **Sidebar:** your projects in buckets you name (Exploring, Building, Finishing, Later, Done), a Status view and Focus.
- **A chat:** the conversation without each step's output (much lighter), a side chat, a panel for files and links, name ideas when renaming, and messages that steer a reply while it works. **Who answers** sends to the chat, its partner (Codex, Claude or Gemini), or Both.
- **Plans:** a use-next order: per family, the plan that resets soonest is used first, down to a floor you pick (10, 15 or 20%). New chats and routines can follow it.
- **Also:** Bugs (bug chats by stage: Working, PR, Preview, Merged; needs GitHub's `gh`), Routines, Automation (runs started by routines and scripts), Images (Codex's pictures), Clean up (disk space in worktrees), Alerts (phone notifications) and a Hackathon board.
- **Background checks only where Lite is used:** from the first time Lite is opened on this computer, it reads each plan's usage once an hour, and every ten minutes asks a local Ollama model (if there is one) to sort chats and checks pull requests of chats you marked Waiting. Before that, none of it runs.
- **Start idle weeks for me** (in Lite's look menu, off unless you turn it on): a plan whose week hasn't started gets one tiny message ("Reply with just: ok") to start it, at most once every six hours.
- **On Windows:** a Slack routine's token comes from the `SWITCHER_SLACK_TOKEN` variable instead of the Keychain.
- Its settings are kept in `lite.json` (and `lite-usage.json`) in the app's data folder.

## Pinned and favorites

- Pin projects and chats to the top of the sidebar: right-click them and choose **Pin to the sidebar**, or click the ☆ in a chat's header. Pinned chats also stay at the top of the chat window's list, running or not.
- Pinned chats show a gold dot when they're waiting for you and a pulsing one while they work. Pinned chats also get a ★ in lists.
- Click a sidebar heading (**Pinned**, **Claude Code**, **Codex**) to fold it away. It stays folded.

## In a chat

- **Find** (`Ctrl+F`) highlights phrases even across bold text and inline code. `Enter` steps to older matches, `Shift+Enter` to newer ones. Matches inside folded tool output open automatically.
- **Message bookmarks** take you back to a particular reply or question. Open a reply’s ⋯ menu or right-click a message and choose **Bookmark**. Edit the proposed name before saving. The name and message location stay on this device. Use **Message bookmarks** in the chat menu or `Ctrl+K` to find, rename or remove them.
- **Jump to latest:** when you scroll up, a button counts new messages as they arrive. Click it, or press End.
- **Chats with drafts** in `Ctrl+K` finds unsent messages, including those in Done and headless runs. A draft for a new chat stays on this device until you send it.
- **Code** is colored by language, in your theme's colors.
- **Times:** hover a reply to see when it came.
- **Export:** right-click the chat, or use `Ctrl+K`, to save it as a Markdown file.
- **Search chats** with `Ctrl+K`, your words and `Ctrl+Enter`. Filter by project and assistant, sort by relevance or recency, and page through all the matching chats. The first search reads chats in the background. Very long chats may only have their earliest and latest messages indexed. Open a result to look for the words in that chat.
- **Recent chats** lists all your recent conversations, 60 at a time. Type words from a title or project name to filter the list. Choose an assistant to narrow it down. Press Enter to look inside messages using the same assistant filter. **Back to recent chats** restores your list.
- **Save search** keeps the query, filters and sort order on this device. Open **Saved searches** in Recent chats or `Ctrl+K` to run it again. Click **Saved** to remove it.

Press `?` anywhere (outside a text box) for the full list of keyboard shortcuts.

## Everyday use

- Click a chat's title to see its details and latest messages before opening it.
- The **⋯** menu on a chat holds the rest:
  - **Resume as a copy:** branches the chat and leaves the original untouched.
  - **Open in the desktop app**
  - **Watch it live**
  - **Browse this chat's folder**
  - **Rename chat**
  - **Copy terminal command**
  - **Show transcript file**
- The app warns before you open a chat that's already running somewhere.
- Anything hard to undo (signing out, removing an account or a phone, quitting) asks first in the app's own box. Esc or **Cancel** always backs out.

## Out of your way

- **Opens instantly:** the hub draws what it knew last time at once (a faint pulse says it's catching up), then brings itself up to date. Pointing at a chat starts loading it, so it opens as you click. On a phone running on low battery, animations pause.
- **Ctrl+Z takes it back:** closing a chat, marking it done, unpinning, unfavoriting and removing each offer **Undo** for a few seconds; `Ctrl+Z` (when you're not typing) does the same.
- **Account autopilot:** when the account a chat runs as runs out mid-reply, the chat carries on as the account with the most room after a moment (**Let me choose** stops it). Setup → Preferences → **Carry on when an account runs out** turns it off.
- **Limit forecast:** the account cards say when a window will run out at this pace, and when the account you're working as will run out within the hour, a heads-up offers the one with the most room.
- **Drafts follow you:** what you've started typing in a chat is kept on the PC too, so you can finish it on the phone (or the other way round); the newest one wins.
- **Focus mode:** `Ctrl+\` (or the chat's ⋯) shows just the conversation; the side list and panel step aside. It's remembered on this device.
- **Plain words in Ctrl+K:** “codex chat in starfall to make the icons”, “queue the patch notes in starfall tonight” or “race fixing the save bug in starfall” open ready to go; nothing is sent until you say so.

## Picking up where you left off

- **Welcome back:** after a while away, the hub opens with what happened meanwhile (replies, files changed, reviews, chats that need you). The first visit of a new day also offers the chats you were in the day before, and **Resume my day** opens the last one.
- **A project's week:** the top of a project page sums up its last seven days (chats, files changed, reviews, what's queued and put off for later), with **Ask Claude for a summary**.
- **What's new:** after an update, a card on the hub says what changed (from `docs/whats-new.md`), once.
- **Tips:** the first time something appears (a chat, pictures, Claude and Codex together, a project page, Ctrl+K), a one-line tip says what it can do, once each. Setup → Preferences → **Show tips** turns them off.

## Keeping itself good

- **Problems:** anything that goes wrong on the page (on the PC or a phone) or in the PC's server is noted, the same one counted rather than repeated. Setup → **Problems and speed** lists them with **Ask Claude to fix this**, which opens a chat in the app's own folder with the error and the end of `switcher.log`.
- **Nightly self-check:** at half past three in the morning, when nothing is working, the app runs its own tests and the look checks at low priority. If something failed, a card on the hub says so. **Run the self-check now** is in Setup; **Check itself every night** turns it off. In the desktop app it checks the installed copy, skipping the few tests that need a developer's copy. The look checks compare within one version: the first night after an update keeps that version's look as the one to compare with, and a real change is reported once, then kept as the new look (the old picture stays beside it as `.was.png`).
- **Look checks:** `node tests/run.js "look checks"` takes a picture of every theme, light and dark, on the hub and in a chat, and compares it with the last time (kept in `%LOCALAPPDATA%\SessionSwitcher\looks`; `LOOKS_RESET=1` keeps new ones). It only looks, it never changes a theme.
- **Speed:** how long the hub, a chat and a reply's first word take on this device, this week against last, in Setup → Problems and speed.

## Speed with long chats

Session Switcher is built to stay quick even with very long chats (hundreds of megabytes):

- Chats open from the end of their transcript and load earlier messages a page at a time, so even a huge chat opens almost instantly.
- The search index is built once, then only reads what was added to each chat since.
- The details drawer reads its counts from the index and its latest messages from the end of the file.
- The list of chats, the project list and the activity board are reused for a moment instead of being rebuilt several times a second, and the check for chats running in terminals is a light query every 10 seconds.
- In the chat window, a reply that's streaming in only re-renders the paragraph being written.

## What keeps it safe

- **Locks:** a locked account won't open chats unless Claude Code confirms it's signed in as the right email and organization. The check reruns before every launch, and immediately after any sign-in change.
- **Usage checks use no usage:** they ask Claude Code for the same numbers its `/usage` screen shows, without sending a message.
- **API keys are ignored:** an `ANTHROPIC_API_KEY` or similar set on your PC is ignored when opening chats, so the account you pick is always the one used. This can be turned off in Setup.
- **Shared data for extra accounts:** every extra account shares your main account's:
  - chats and checkpoints (`/rewind`)
  - task lists and plans
  - skills, agents, commands, rules, output styles and plugins
- **Synced settings:**
  - Settings and keybindings are copied over whenever the main copy is newer. CLAUDE.md is a link to the main copy, so every account reads the same rules, once.
  - MCP servers, approved tools and trusted folders are added if the account lacks them, never overwritten.
- **The file viewer only reads:**
  - It opens files inside the chat's folder or your user folder, never anything else.
  - Hidden folders like `.ssh` stay closed, and sign-in files never open.
- **Nothing is deleted:**
  - "Merge and share" moves files into your main folder and keeps the account's old folder aside.
  - Removing an account keeps its sign-in folder.
- **Crash-safe settings:** `accounts.json` is written atomically, with a backup, and restored automatically if it's ever damaged.
- **Approvals can't be clicked by accident:** an approval card only takes the keyboard if you aren't typing, so a keystroke meant for the message box never approves a step.
- **Local only:** the app listens only on 127.0.0.1, and every request needs a per-launch token. Requests from other websites are refused, and the fonts are bundled, so nothing loads from the internet.

## Setup & health

The gear's dot turns gold or red when something needs attention. Setup checks:

- Node.js and the Claude Code version
- your chats folder
- each account's sign-in and lock
- each extra account's shared data
- sign-in overrides set on the PC

Links at the top jump to each section: Health, Alerts, Preferences, Codex, Phone, Problems and App. Fixes are one click: update Claude Code, sign in, merge and share, or set the `claude` path. The command boxes save as soon as you click away from them. The preferences there cover:

- alerts, petals and animations
- where chats open
- your terminal
- the sync options
- the app window

## Files

- `server.js`: the local server.
- `lib/`:
  - `accounts.js`: sign-ins, locks, sharing.
  - `sessions.js`: the chat list, previews, search.
  - `chat.js`: the chat window's engine and live activity.
  - `usage.js`: plan usage per account.
  - `codex.js`: Codex chats, sign-in and usage.
  - `codexhomes.js`: extra Codex accounts and Ollama (their own homes, linked to `~/.codex`).
  - `openclaw.js`: OpenClaw agents' sessions (the list, and transcripts read from their store).
  - `projects.js`: each project's documents, pictures and banner, new and added projects, and the prompts.
  - `sharecopy.js`: **Make a copy to share**.
  - `chatprefs.js`: remembered modes, models and effort, and each Claude chat's Codex helper.
  - `remote.js`: phone access (pairing, paired phones).
  - `routines.js`: routines: schedules, watchers (Slack, commands) and their runs.
  - `files.js`: the file viewer (text, pictures, videos, sound, PDFs).
  - `system.js`: terminals and processes.
  - `health.js`: the Setup checks.
  - `store.js`: safe file writes.
- `index.html`, `styles.css`: the page and its look.
- `ui/`: what runs in the page, loaded in the order `index.html` lists (they share one scope):
  - `base.js`: shared helpers, plan usage, live activity, the data the hub shows.
  - `organize.js`: groups, sub-sessions and the Commander.
  - `hub.js`: the top bar, the sidebar, the hub and each project's page.
  - `create.js`: the prompt book, new projects, **Make a copy to share**.
  - `motion.js`: the animations and clocks.
  - `actions.js`: a chat's details drawer, menus, and what buttons and menu items do.
  - `setup.js`: Setup, phone access, Appearance, alerts and the live pill.
  - `palette.js`: the command palette (`Ctrl+K`) and the file viewer.
  - `events.js`: clicks, the account dropdown, live updates, confirmations, right-click, the shortcuts sheet.
  - `chat-feed.js`, `chat-live.js`, `chat-compose.js`, `chat.js`: the chat window (drawing the conversation; live events, permissions and the crew; the message box; opening, closing and the rest).
- `theme.js`: themes, light and dark, text and interface size. Every color in `styles.css` is a variable named after its original value (`--c-a5463f`), and each theme recolors them all from a few seed colors.
- `fonts/`: the bundled font pack (SIL Open Font License; `fonts/OFL.txt` has every notice). The catalog, sets and size matching are in `theme.js`.
- `mobile/android/`: the Android app (a small WebView remote) and its build script.
- `mobile/ios/`: the iPhone app (a small WebView remote), as an XcodeGen project.
- `Session Switcher.command`, `macos/`: the Mac launcher and the icon for the app it makes in Applications.
- `tests/`: the tests (see **Testing changes** below).
- Created as you use it (next to the app, or in the folder `SWITCHER_DATA_DIR` names):
  - `accounts.json`: your accounts and preferences.
  - `history.json`: which account last opened each chat.
  - `chat-names.json`: your chat renames.
  - `projects.json`: projects you created or added here.
  - `banners.json`: the banners you picked.
  - `prompts.json`: your prompts, once you edit them.
  - `chat-prefs.json`: the modes, models and effort you chose, and which Codex helper goes with which chat.
  - `devices.json`: phones you paired (hashed keys only).
  - `routines.json`: your routines and their history (tokens stay in the Keychain).
  - `switcher.log`: the app's log.

Session Switcher never edits your chat files.

## Testing changes

`npm test` (or `node tests/run.js`) checks everything, with no packages to install. It needs Node.js 22 or newer and Edge or Chrome.

- **Logic checks** (`tests/unit.test.js`): "Make a copy to share" never takes anything personal, the file viewer never opens sign-in files or keys, phone pairing codes work once, and long chats page back without gaps or repeats.
- **Browser checks** (`tests/ui.js`): a headless browser clicks and types through menus, dialogs, the chat window, the model picker, every theme (light and dark, checking the text is readable) and the phone layout. They run against a made-up demo world (`tests/demo.js`), never your own chats.
- The tests start their own copy of the app on a free port with a throwaway data folder, so they never touch the Session Switcher you're using.
- `node tests/run.js chat menus` runs only the named browser checks; `SHOTS=folder` also saves screenshots.
- **Claude and Codex together** (`tests/duo.test.js`, `tests/pairs.test.js`): what each one is told it missed, Both taking turns, one process per conversation, resuming after a restart, starting over when a conversation is gone, with stand-in chats.
- **Every button, on the real server** (`node tests/press-everything.js`, by hand on Windows, about half an hour): presses everything the app shows, and what each press opens, in a pretend computer with its own home folder and a stand-in Claude, Codex and Gemini, and lists script errors, what the server refused, and buttons that did nothing. The demo world answers for the server, so it can't show a route that's missing; this can. `tests/workspace.test.js` also checks that every address the page asks for exists and can be reached.
- **The way the installed app runs them** (by hand on Windows): the installed app runs on Electron's own Node, which isn't quite plain Node, so a thing can pass one and fail the other. Set `ELECTRON_RUN_AS_NODE=1` and run `"%LOCALAPPDATA%\Programs\session-switcher\Session Switcher.exe" tests\run.js`, which is what its nightly self-check does. Without that variable the program starts the app instead.
- **For real, by hand** (`node tests/real-duo.js`, not part of `npm test`): drives real Claude and Codex through the app, with your own sign-ins and a little of their usage (one-line replies, Claude on Haiku). Codex joins a Claude chat and reads it, Claude reads Codex back, Both takes turns, a restart picks up where it was, a Codex chat brings Claude in, a lost conversation starts over, and the window shows it all in one feed. It uses scratch projects in the temp folder and cleans up after itself, archiving its Codex conversations through Codex. `REAL_DUO_LOG=1` also prints the app's log.
- **Voice, for real, by hand** (`node tests/voice-real.js`, not part of `npm test`): plays spoken clips (two Kokoro voices and, on Windows, the system voice) into a virtual microphone in a hidden browser, against a test copy of the app using your downloaded voice models (linked, never changed). It checks tap and talk, push-to-talk, a quick tap, losing the window, Esc, the wake word with and without a pause, ordinary talk that mustn't wake it, and talk-back. Name scenarios to run only those; `SS_VOICE_DUMP=folder` saves the audio of a missed wake.

GitHub runs the same tests on Windows and on a Mac for every push and pull request.
