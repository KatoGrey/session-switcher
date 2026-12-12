# Take a breath mid-command, bookmark a reply and pick up where you left off

**Voice gives you more time to finish.** With Tap-to-Toggle or a wake word, you can pause for up to three seconds by default. Keep talking and Switcher treats both parts as one command. In **Setup → Voice → Pause before finishing**, choose 1.5, 3, 5 or 8 seconds, or pick **Done only** to finish by hand. Push-to-talk still ends when you release the key.

- During the dictation countdown, tap the mic to keep talking or edit the text to stop the send. To review every dictation first, choose **Put in message box** under **Dictation send mode**.
- If you reach the 110-second recording limit, Switcher keeps the transcript for review without running a command.

**Get back to a specific message.** Choose **Bookmark** from a reply’s menu or right-click a message. Give it a name, then open **Message bookmarks** from the chat menu or Ctrl+K. Switcher can load earlier messages and unfold the right chapter for you. Press **Alt+0** to jump back and forth between your last two open chats.

**Search across chats.** Type a phrase in Ctrl+K and press Ctrl+Enter (⌘+Enter on Mac). Filter by project or assistant, change the sort order, and page through the matches. **Save search** keeps those choices on this device. **Recent chats** now goes past the first 60 conversations.

**Keep track of unfinished work.**

- Find unsent drafts with **Chats with drafts** in Ctrl+K. Open **Outbox** to pause, resume, copy or remove plain text messages waiting for a connection. Retrying a delivery after a lost reply avoids sending the same message twice.
- Edit a queued task’s prompt or time, pause it across restarts, or choose **Start now** when an account has room. If a start fails, **Review & retry** lets you check the prompt first.

**Faster navigation and fewer layout glitches.** The project picker draws the rows you need, even with thousands of projects. Long chats do less work as replies arrive, and change tracking groups file reads to speed up the first snapshot. We also fixed controls that slipped off screen on phones and at high zoom, and a Triage Deck that could stop responding after a quick reopen.

## Earlier in 6.23.1 — Fresh Commander chats and more reliable chat switching

**Start a fresh Commander chat.** Right-click Commander in the sidebar or the open chat’s title and choose **Start a fresh Commander chat**. It works even before you’ve sent a message. Your earlier conversation stays in your history. A normal click reopens the current Commander.

**Switch chats with confidence.** The last chat you select stays selected, even if an earlier request finishes late. While a chat opens, its message box waits for the conversation and draft to load. You won’t see the previous chat’s messages under the new title.

- Clicking a chat immediately after dragging another one works again.
- Switching between long chats takes less work, especially when you have a large history.
- If you switch away while sharing text or a picture from Android, you can retry the share without putting it in the wrong chat.

## Earlier in 6.23.0 — Voice that reaches the right chat, and shows you what it did

**Talk to any chat, not just the open one.** Voice commands used to go into whatever chat you had open. Now "Hey Switcher" (or the mic) works out which chat you mean:

- **Switch** by saying most of a chat's title, with or without "the" or "chat", including chats that aren't open (any chat in your history): "open the Roblox research chat", "switch chats to the hub review". "Show me …" and "pull up …" need the word "chat" (or "Hey Switcher" first), since you say those to assistants too.
- **Send a message to another chat:** "send a message to the top 10 songs chat saying add five more", "tell the Roblox shooter chat to add a sniper rifle" or "message the hub review chat, are you done?". That chat opens and the message goes in the way your dictation does (countdown, at once, or as a draft, as set in Voice). Question marks, exclamation marks and "please" stay in.
- **Start a chat with something to say:** "new chat about the weather this week", "new Codex chat to fix the tests" or "start a new chat and ask it …". With no project named, it starts in the project of the chat you're in, or the one picked on Home.
- **Answer, stop, close or pin a chat by name:** "allow the bard chat", "always allow the bard chat", "deny the bard chat and tell it to use npm ci", "stop the shader chat", "close the dialogue rewrite chat", "pin the tavern chat" (or "unpin"). Say "chat" after the name, or start with "Hey Switcher", so "close the dialog" or "stop the build" said to an assistant stays a sentence for it.
- **Say a number.** While voice listens, the chats you can see (chats in the sidebar, the cards on Home, the list beside a chat) get small numbers. Say "open 2", "open number three" or "send to 1 saying shorter please".
- **"Which one?"** When two or three chats match what you said about equally well, voice lists them, numbered, and asks. Say the number or "the first one", click it, say "cancel", or let it lapse. Two open chats with the same title (Claude and Codex on one task, say) are told apart by their assistant; older chats with the same title count once.
- **Go back, or undo.** "Go back" (or "take me back to the last chat") returns to where you were before voice moved you, and so does "Hey Switcher, undo that" right after a switch. "Undo that", "never mind" or "scratch that" during a send countdown stops the message and leaves your words in the box.
- If you say "Hey Switcher, open …" and no chat matches, it tells you, and nothing is typed into the open chat. Ordinary dictation that happens to start with "open", "tell", "send", "stop" or "close" still goes in as you said it.

**See what voice did.**

- The countdown says where the message is going (**Sending to “Tavern brawl encounter…” in 2.5 s**), and says **Not sent** when you stop it.
- When voice switches chats, a ring pulses once around the chat it opened.
- After the wake word, the edge of the window glows softly while voice is listening for you, and the mic button's ring grows and shrinks with your voice.
- The words it heard appear one at a time in the voice card.
- With reduced motion on, all of this stays still. Imperial and Rebel are unchanged.

**Small fixes across the app.** In the new design and the Studio looks (Imperial and Rebel are unchanged):

- Triage and Mission control show the account ring beside "as <account>" again (it was an empty gap). Mission control's assistant filters appear only when two or more assistants are live, each with its count, and its **Mark as read** button now has a name screen readers can read.
- In light looks, the Full access switch's track shows when it's off (it looked like a lone dot).
- Your day tiles no longer leave one word or number alone on a second line, and **Your day at a glance** lines up with **Awaiting you** beside it.
- With a terminal docked beside a chat, the hints under the message box break between hints, never inside one, and the classic header keeps the "/" on the line with the project name.
- In the classic header, a chat with many chips beside its title (branch, account, status, mode) keeps room for the title; the chips wrap to a second line instead of shrinking the title to a letter or two.

## Earlier in 6.22 — Docked Terminal, native coder controls, Triage Deck, and Mission Control

**Docked interactive Terminal beside any chat.** Run commands, inspect test output, or resume a full Claude Code TUI (`claude --resume ...`, PowerShell, zsh, vim) right inside Session Switcher without juggling separate windows. Click **>_** in the chat header, press **Ctrl+J** (**Cmd+J** on Mac, or **Ctrl+`** on Windows/Linux), type **/terminal**, or say **"open terminal"**.

- **Real cross-platform PTY, multi-tab.** Runs native Windows ConPTY or POSIX PTY on Mac with zero native addons. Open multiple tabs (`+`), switch between them, drag the split divider, scale text with the bottom-right zoom slider (**− ● +**), and match any of the 44 dark and light themes automatically.
- **Send to chat.** Pull selected terminal text (or the latest output) straight into your chat message box with one click.
- **PC-only by design.** Terminal sessions only run locally on your computer and stay hidden when accessing Session Switcher from a phone or remote device.

**Inline Run (`▷`) and Paste to Terminal (`>_`) on chat code blocks.**

- Short single-line commands (like `claude --resume <id>`, `npm test`, or `git status`) render as compact command bars with one-click **Run (`▷`)** and **Copy (`⧉`)** buttons.
- Multi-line code or prompt blocks offer **>_ Terminal**, which sends the text into the active terminal tab using bracketed paste **without pressing Enter** so you can review or edit before running.
- **Destructive command guard.** Commands that recursively delete files, pipe remote scripts into a shell, run encoded PowerShell, or wipe git state (`rm -rf`, `Remove-Item -Recurse`, `git reset --hard`, `git push --force`, etc.) always ask first, showing the exact command verbatim and defaulting to Cancel.

**Instant `!` shell mode, coder slash commands, and an editable follow-up queue.**

- **Type `!` at the start of the message box** (like `!git status` or `!npm test`) to run a command straight in the docked terminal using zero AI tokens. Press **Esc** to leave shell mode.
- **Native coder slash commands** work across Claude, Codex, Gemini and Cursor chats (while still letting any matching Claude skill take precedence): **/terminal [cmd]**, **/worktree [name]**, **/diff**, **/compact**, **/clear**, **/cost**, and **/copy**.
- **Visible editable queue while an agent is busy.** Sending a follow-up while an assistant is still replying holds it in a compact **Queued** bar right above the message box, with **Edit** (pulls it back into the box), **Send now**, and **✕**. It dispatches automatically when the reply finishes, and stays safely held if you hit Stop.

**Live git branch badges, working-tree `/diff`, and isolated Git Worktree chats.**

- **Branch and `+N −M` stats in the chat header.** Git project chats show the active branch and live added/removed line counts, updating automatically after each turn. Click the `+N −M` pill (or run **/diff**) to inspect the full working-tree diff including new untracked files.
- **Isolated Git Worktree chats.** Tick **Start in an isolated git worktree** inside **New chat** (or run **/worktree [branch-name]** or pick it from the branch menu) to spin up a dedicated branch (`ss/<name>`) and `.claude/worktrees/<name>` folder without touching your main checkout. Worktree chats show a **WT** chip in the header and can be safely removed from the branch menu once clean (keeping the branch in git).

**Triage Deck.** When several chats are waiting on your OK or have finished replies, you don't have to open them one by one. Click **Triage** at the top of Awaiting you, press **Ctrl+Shift+A**, pick **Triage what needs you** in Ctrl+K, or say **"open triage"**.

- Waiting approvals and unread replies stack into one focused card at a time with a progress bar across the top.
- Answer from the keyboard (**A** to Allow, **S** for Always, **D** to Deny with an optional note, **R** to quick-reply inline, **M** to mark read, **O** to open the full chat, **← / →** to skip) or by voice ("allow once", "deny", "next", "mark as read").
- Live updates keep the deck in sync without wiping a reply you're typing, and it settles on an **All clear** card when everything is handled.

**Mission Control grid.** Watch and steer multiple running agents side by side without leaving the hub. Click **Live grid** in At work, press **Ctrl+Shift+G**, open **Mission control grid** from Ctrl+K, or say **"open mission control"**.

- Shows awaiting, working, and ready chats in a live 2×2 grid with quick filters (All, Awaiting, Working, and per assistant).
- Approve tool requests, send quick follow-up messages, or stop a running turn straight from each tile, with live step status and activity sparklines.

**Inline diff peeks and smoother chat motion.**

- Every file-editing step (from Claude, Codex or Gemini) now has a **Peek diff** button beside Open. Clicking it, or clicking a changed file in the side ledger, shows colored `+` / `−` lines in the preview panel even before a git diff is ready or when browsing older history.
- Folding and unfolding step groups, shared context drawers, and completed-chat panels now expand smoothly instead of snapping open. Imperial and Rebel keep their instant 6.20.0 behavior.

**Multi-agent crew polish.**

- Gemini replies now offer **Review with Codex** and **Review with Claude**, and findings hand back to Gemini cleanly.
- When two assistants reply back-to-back in a shared chat, a subtle handoff divider (like **Claude → Gemini**) separates their turns so it's clear at a glance who picked up the thread.

**Voice 2.0 briefings and inline waveform.**

- Say **"catch me up"**, **"brief me"**, or **"how are my agents doing"** (or pick **Catch me up** in Ctrl+K) for a quick spoken and visual status summary of waiting approvals, unread replies, and active agents — with a one-click **Open triage** button when anything needs you.
- Clicking the microphone inside a chat or on Home now shows a live reactive waveform right inside the message box with **Done** and **Cancel**, instead of stacking a separate floating pill over it.

**Expanded sidebar peeks and fluid workspace transitions.** In the new design:

- Resting the pointer on **Recent chats**, **Pinned chats**, or **Your projects** in the sidebar now glides out the same hover peek card used by Active now — showing a chat's last prompt and **Continue**, or a project's live agent count, latest threads, **New chat**, and **Open project**.
- Opening a chat or local site in Split View glides the new pane in smoothly over a refined divider grip, and switching files in Your work's PR patch browser fades cleanly between diffs.

## Earlier in 6.21 — Gemini works like Claude and Codex now, full access for every agent, and voice control

**Gemini, live.** If you use Gemini in Session Switcher, this release is for you. Gemini chats (Google's Gemini models, through Google's Antigravity CLI and your Google AI plan) used to run one reply at a time and couldn't stop to ask you anything. They now run as a live session, the way Claude's and Codex's do.

- **No more empty answers.** When Gemini needs your OK to run a command or read something outside the project, a card appears in the middle of its reply with the same Allow, Always and Deny as Claude's, and Gemini carries on as soon as you answer. Before, the reply just ended with nothing in it.
- **Or never get asked.** Turn on Full access (below) and Gemini works straight through, along with Claude, Codex and Cursor.
- **No getting stuck on files.** In Plan and Edit files, Gemini may read any file or web page, so a file in another project doesn't stop it.
- **The right mode from the start.** New Gemini chats start in the mode you choose (Setup → Assistants → New Gemini chats start in). Until you choose, they follow Claude's: if Claude skips all checks, Gemini gets Full access.
- **Switch model or mode mid-chat.** The change reaches the running chat at once; nothing restarts, and your next message waits until it's done.
- **Show it pictures.** Screenshots and images go to Gemini with your message.
- **Pick up where you left off.** Reopening a Gemini chat carries on the same conversation, without showing the old messages twice.
- **Your tools come with it.** The MCP servers you've added to Antigravity work in its chats, and a card says exactly which server and tool is asking. Latitude's read-only tools run without asking, as they do for Claude and Codex (Setup → Gemini).
- **A browser of its own.** Gemini gets the app's built-in browser, with the browser pane beside its chat so you can watch it work, and Playtest can use it.
- **Subagents work again.** Gemini subagents, like the researcher, follow the same defaults as new chats.
- **Steadier.** A dropped connection no longer leaves Gemini running in the background, a stopped chat stays stopped, and steps after Gemini restarts are never mixed up with earlier ones.
- Prefer the old way? Setup → Gemini → How Gemini runs switches back to one-off runs, and a setup with an API key keeps those.

New to Gemini here? Turn on Setup → Gemini → Use Gemini too, and sign in with the Google account that has your Google AI plan.

**Full access for every agent.** One switch lets Claude, Codex, Gemini and Cursor all work without asking. It's at the bottom of the sidebar, above your account (in the top bar in the classic look), at the top of Setup → Assistants, and in Ctrl+K ("Give every agent full access").

- On: every open chat that would ask first stops asking, and new chats start that way, as do partners, queued tasks, routines and subagents. Approvals already waiting are allowed.
- Off: the chats it changed go back to how they were. If one can't, it tells you which.
- Plan, Read only and Companion's chats aren't changed, and a question a chat asks you still waits for you.
- The first time you turn it on, it explains what that means.

**Voice control, all on your own computer.** Turn it on in Setup → Voice. Speech recognition, the wake word and the talking voice all run on your computer's processor: no audio leaves it, nothing is saved to disk, and you don't need a graphics card or a powerful PC. It works on Windows and on Macs (Apple Silicon and Intel).

- **One download, when you want it.** Voice Essentials (about 480 MB) understands what you say; the Complete Voice Pack (about 800 MB) adds the wake word and the talking voice. Nothing downloads until you choose, and while Voice is off it uses no memory or processor. When you haven't spoken for a few minutes, it frees its memory again.
- **Push-to-talk from anywhere.** Hold **Alt+`** (Control+` on a Mac), speak, and let go: it works even with another app or a game in front. **Alt+Shift+`** (Control+Shift+`) starts listening without holding a key. You can change both keys.
- **A small voice pill floats over other apps** while it listens, so you know it heard you when Session Switcher is in the background.
- **Say what you want done.** "New Gemini chat in my project to tidy the README", "ask Codex in my project to fix the tests", "switch to the login chat", "next chat", "what needs me", "queue a task to update the docs", "stop", "open Setup". Your project and chat names are matched even when the words come out a little off.
- **Talk in a chat.** Anything that isn't a command goes to the open chat as your message. It sends after a short countdown you can cancel, or set it to wait until you say "send", or to send at once.
- **Answer approvals by voice.** Say "allow", "deny", "always allow", or the option you want. Before allowing a command or a file change by voice, it asks for a quick "confirm" (you can turn that off).
- **Conversation mode.** After a chat answers, the mic opens again for your reply. Say "stop" or press Esc to pause.
- **Hands-free wake word** (optional): a short phrase of your own, like "hey switcher", with a sensitivity setting.
- **Talk-back** (optional, off at first): a natural-sounding voice that confirms what it did, tells you when a chat is waiting for you, or reads short summaries of replies, at the speed you like.
- In Setup → Voice: pick your microphone, watch its level, and test what it hears. Soft sounds when it starts listening and when it understood a command. On a Mac, it asks for microphone permission the first time.

**While you were away.** Back after two hours or more, Home opens with a card showing:

- how long you were away
- the replies that finished, how long your assistants worked and the lines they changed
- the chats that did something: the ones waiting for you first, then any that stopped with an error

Click a chat to open it; **Got it** puts the card away. It's in the new design, and it starts counting from the first time you open this version.

**Your day, by assistant.** Under Home's numbers, a slim bar splits today's agent time between Claude, Codex, Gemini and Cursor in their colours, with each one's time beside it. When today beats your most agent time, lines changed or tokens in a day, or your longest streak, a note says so once and the number lights up for a moment.

**Smoother to move around.** In the new design:

- A chat opens with its name at once, while it loads, and the page behind it sinks back a little.
- Switching chats cross-fades from one to the next. Until the next one is open, the message box waits, so nothing you type goes to the chat you're leaving. If it can't open, everything goes back as it was and it tells you why.
- Pages slide the way you're going. The highlight in Ctrl+K, Home's bar of sections, a project's tabs and the filters in Your work glide to what you pick.
- A chat's header lifts as you scroll, and a thin ribbon runs under the message box while it works.
- Imperial and Rebel open, switch and close chats exactly as in 6.20.0, with none of the new motion.

**Faster.**

- Home redraws 30–40% faster when your chats update.
- With a chat open, the hub behind it waits until the chat closes instead of redrawing on every update.
- Your PC only sends the windows activity that changed.
- Long chats do about half the work while a reply streams.
- In the tray or minimized, the window doesn't redraw or reload the chat list until it's back. It used to do both every few seconds, all day.

### Fixed in 6.21.7

- **Copy picture** in the file viewer always said it couldn't copy and sent you to the folder. It copies the picture now, and so does Copy picture in the full-size view of a chat's pictures. Drawings (SVG) copy too, as a sharp picture in their own shape.
- **Copy markdown** (and Copy text) in the file viewer could say "Copied ✓" when nothing was copied: in 6.21.2 to 6.21.4 on the PC, and on a phone or another computer every time. It copies now, and when a device won't let it, the text opens selected so you can copy it yourself.
- Copying from the built-in browser's menu, a problem report and a skill's location or set-up command works on a phone too, and only says "Copied" when it did. So does Copy in Switcher Lite's file view and its sign-in links.

**Chats and Gemini**

- Consecutive file reads and tool steps from Gemini, Cursor or Claude now stay inside one compact step box (showing up to three rows while working, then folding to a single summary line when the reply ends) instead of stacking into a long column of separate boxes.
- Gemini's step checklists now appear in the Files & output panel beside the chat, subagent calls show as labelled chips without repeating the role name, and background subagent reads no longer split a streaming sentence in half.
- In the new design, expanded step groups sit inside a single frame without double borders, and Gemini model names read in order ("Gemini 4 Argon Medium").
- Stopping a chat (Stop or pressing Esc twice) also stops active Codex, Gemini and Plan helpers, and mid-reply model or mode changes wait cleanly until the current turn finishes.

**Voice and overlays**

- The floating Voice pill now sits above the chat message box instead of covering the controls, adapts to light themes so Done and Cancel stay clear, and stacks below toasts without overlapping.
- Toasts and the Voice pill now stay visible on top of open Setup, Skills and other modal dialogs instead of sitting behind them, and toasts stay near the bottom edge of a modal rather than floating across its middle.
- Saying "stop" by voice stops the running reply instead of closing the chat. Spoken commands also route directly to crew models and Companion, carry prompts into Race and Queue dialogs, and play talk-back replies one after another without cutting each other off.

**Desktop app, security and Switcher Lite**

- Quitting from the tray on Windows now lets a downloaded update finish installing, and shutdown no longer hangs if the local server is slow to stop. On Macs, open-at-login detection, beta update checks and Companion window sizing work properly on Electron 44.
- The Skills safety scanner now flags high-risk findings when reviewing skills so risky entries aren't left checked, and project files starting with two dots (like `..env`) open normally.
- Fixed Routines' stuck-run timeout and duplicate manual runs, Home PC sync temporary database collisions, re-enabling disabled Codex skills, and Ctrl+K / Escape focus layering over open dialogs.
- In Switcher Lite, deleting a routine opens its confirmation prompt properly, pending partner approvals stay visible after a reload, photo uploads finish before sending, and the web manifest and icons load on remote devices.

### Fixed in 6.21.5

- Since 6.21, the desktop app didn't show its notifications (a chat needs you, a chat replied). They're back.

**Voice**

- The wake word missed "Hey Switcher" about one time in ten, and more often after it had woken once. It now listens twice, a fifth of a second apart, and catches it nearly every time.
- Before it chimes, it checks that what it heard really was the wake phrase, so talk that only sounds a bit like it ("hey, switch it off") no longer sets it off.
- "Hey Switcher, open my work" in one breath lost words or did nothing. It works now, and so does "Hey Switcher", a pause, then the command. Words after the wake phrase are kept even when they repeat it ("Hey Switcher, open Session Switcher").
- Words could go missing from the start of what you said when the PC was busy. Every word is kept now.
- A quick tap of the key, switching to another window while holding it, or pressing Esc could leave the microphone on. It always turns off now.
- After a wake word or a tap, if you say nothing, it stops listening after a few seconds instead of keeping the microphone open for two minutes. Clicking Done keeps everything you said after the wake word.
- What you dictate goes to the chat you were in when you spoke. If you've moved to another chat by the time it's ready, it isn't added there.
- Saying "allow" now asks for a quick "confirm" for anything except reading files and searching. Before, only commands and file edits did. When you spoke the request hands-free, you can answer "confirm" or "cancel" by voice too, and an unanswered confirm lapses after 30 seconds.
- If the speech engine stops answering or keeps crashing, it restarts by itself, waits between tries, and tells you once instead of failing on every word. A long transcription no longer makes it restart.
- Cancel now works while a voice download is being put in place, and the copy you had stays as it was.
- The wake word listens only at the PC itself, not in the app on your phone or another computer.

**Latitude, Gemini and Full access**

- A Postgres or other database query that changes data (delete, update, insert and the like) now asks before it runs, in Claude, Codex and Gemini. Before, any Postgres query ran without asking. Plain reads still run straight away.
- Latitude tools that change something now ask wherever the change sits in the tool's name (like "get-and-resolve-…"), not only when it comes first.
- Turning Full access off while a Codex, Gemini or Cursor chat is mid-reply: that chat goes back when its reply ends, and the message says so. Before, it counted that chat as already changed back.
- If a request a chat was going to allow by itself can't be answered, you now get the usual card to answer it. Before, the chat could sit waiting with nothing to press.
- Gemini: sending a new message while Gemini waits for your OK now tells Gemini you declined, so it can carry on knowing that. Before, the step just failed.
- Gemini: a message sent while the chat is stopping is refused with a clear note, and messages that were waiting come back to you.
- Gemini: requests it runs without asking (Full access, Latitude reads) no longer flash a card or show the chat as waiting.
- Gemini: a chat whose start-up failed no longer tries to reopen an empty conversation.
- Gemini subagents on Windows: prompts with quotes or other special characters arrive whole.

### Fixed in 6.21.4

- Voice: the Speech engine downloaded but still showed Download, so nothing in Voice could start. It now shows Ready. If you downloaded it in 6.21.2, it shows **Update** once (about 22 MB).
- Talk-back couldn't speak with the engine 6.21.2 downloaded. Voice now uses an engine version that can.
- Hands-free commands could lose their first words ("Ask Claude to…" came through as "Claude to…"). The half second before you start speaking is kept now.
- Voice downloads could fail to unpack on a PC where Git's Unix tools come first on the PATH.

## Fixed

- Opening a Codex chat full of pictures could break Codex's connection every time, restarting every Codex chat on that account. That chat's history is now read a few turns at a time.
- Turning Full access off quietly left a chat on full access if it couldn't change back. It now tries again, then names the chats it couldn't change.
- Commander could start two Claudes on one conversation.
- A stopped Codex (its account removed or set up again) could start again on its own.
- Renaming a Codex account ended its running chats.
- A queued task you removed while its chat was starting was still sent.
- "Restart when idle" didn't count new chats that were still starting.
- A chat set to carry on when usage came back stayed in memory for days after it closed.
- A message that couldn't be sent could drop out of a very busy chat before you saw it.
- Quitting just after opening or closing a chat could forget that change.
- A late save of a draft could bring back text you'd already sent.
- Copy terminal command for a Codex chat on another account used the main account.
- A message sent while Codex was reconnecting could hide an older one that never went.
- Adding a skill pack left its download behind on Windows when the review stopped part-way, until the next day.
- Your work: the details slid in again on every redraw (a file picked, a letter typed in the search), and a newly picked item kept the last one's scroll.

## Earlier in 6.20 — Your day in numbers, and a hub that fits your screen

**Your day in numbers.** Under the box that asks what to work on, Home now shows how much you and your assistants got done today:

- **Chats today**, against a usual day for you.
- **Agent time**: how long your assistants worked today, added up across chats. Three chats working for an hour make three hours. It also shows the most chats that were working at once.
- **Tokens today**, with a bar against a usual day.
- **Lines changed**: what replies added and removed today. A branch switch, an install, lock files and build output don't count.
- **Streak**: the days in a row you've worked, and your longest.
- **Best day**: your most tokens in a day. When today beats it, it says so.
- On a wide screen, the **last 14 days** as bars, with a line where a usual day comes to. Below them, the **last 26 weeks** as squares, one a day, darker the busier. Hover one to see that day.
- **Every day →** opens the full Tokens page (every day for 90 days, each project, the biggest chats), which used to be only in Switcher Lite.

**Last week, summed up.** On Mondays a card above it sums up the week before: tokens, chats, the days you worked, agent time, lines changed, your best day, the three projects that used most, and how it compares with the week before. **Got it** puts it away for the week, and **Last week** brings it back any day.

Tokens and streaks come from the chats' own records, so they reach back months and count Claude and Codex chats wherever they ran, a terminal included. Gemini's tokens are counted for its chats in the app. Agent time, the most at once and lines changed are counted by the app for its own chats, from Claude, Codex, Gemini and Cursor alike, starting with this version. Lines changed also fills in the days before from each reply's kept changes. Cursor doesn't report its tokens, so it counts toward time and replies only.

**A hub that fits your screen.** Home used to keep everything except your live chats in a narrow column on the right. On a wide screen, the left side stood mostly empty on a quiet day, and your accounts, your day and recent chats were out of sight below.

- Home now lays itself out for the width you have. On an ultrawide screen it uses three columns: what needs you, what's working and your recent chats; your day at a glance and Companion; then your accounts. On an ordinary screen the right column takes a third of the width. On a narrow window or a phone, everything is in one column.
- **Recent chats** sits with your live chats, where its titles have room.
- **Your day at a glance** has its hour marks back when there's room for them.
- The bar of sections under the box is shorter. It shows what has something in it, plus Your projects, and **More** lists every other section. The classic look keeps the full bar.

### Fixed in 6.20

- An account opened on Home could squeeze its dial and numbers side by side in a narrow column, so the numbers broke a word to a line and its buttons ran off the card. The dial now sits above its numbers when the card is narrow.

## Earlier in 6.19 — A new design, and Skills

**A new design.** Session Switcher has a new look: crisp corners, flat surfaces, quieter colour, and the sidebar beside your chats. It's on for the eight main themes; Imperial and Rebel look exactly as before. Everything you can do is still where you'd look for it. To go back to the classic look, turn off **Setup → Appearance → New design**.

- **Dark** is now near-black and neutral, with off-white text and a cobalt accent, in the new design and the classic look alike. Colour is kept for what it means: who's working, what needs you, and what's open.
- Your pages sit on one raised sheet over soft light in your theme's colours. The sidebar holds the search, your account and the alerts.
- **The room reflects your work.** The light behind the sheet belongs to your assistants: Claude's brightens while a Claude chat works, Codex's, Gemini's and Cursor's too. A warm light rises over the room when a chat needs your OK, so you can tell from the corner of your eye. Dark keeps the room still: only a faint warm light when a chat needs you.
- Titles are in a serif (Source Serif 4), or in the heading font you picked. Home's headline puts its state word in italic, in that state's colour: in "Two chats *await* you", *await* is gold.
- **Home** opens with a box that asks what to work on next. Type, pick the project, the assistant and how it runs, and press Enter. Below it are one-click suggestions and a bar of the page's sections that stays in view. Pull requests, recent chats and your projects are all still there.
- In a chat, the line beside each reply takes its assistant's colour, and light pours down it while one is replying. The light around the message box sweeps round once as you click into it.
- In a long chat, the conversation map beside it is the scroll bar: drag it, click a mark or a point, or use the wheel over it. The browser's own scroll bar is hidden while it shows.
- Going to another page, only the sheet moves, and the sidebar's highlight slides to where you went. A new theme opens out in a circle from the button you pressed. Dialogs, menus and Ctrl+K open with a spring.
- The sidebar stays beside a chat; drag a chat in its **Active now** to put it in a new place. Focus mode (`Ctrl+\`) gives the conversation the whole window.
- A project's page has its picture, or its colours, running to the edges. **Your work** shows its four counts as tiles you can press. Recent chats, Routines and every dialog use the same cards.
- The main themes have cleaner colours, with even steps between surfaces and borders you can see. Sage now uses one moss green with ivory text.
- On a phone, Home's box and the cards fit the screen. It stays as light on your computer as before: what moves is drawn by the graphics card, and it rests when you're away.

**Skills.** A new page in the sidebar, between Connections and Subagents, for the know-how your assistants pick up when a task calls for it.

- **Installed** lists every skill Claude, Codex, Gemini and Cursor have, grouped by where it came from. Each one has a switch per assistant and Auto, Manual or Off. Changes happen at once, and each comes with Undo.
- Each skill shows what it adds to every chat and how often it was used in the last 30 days. Press it for its details: what it does, when it switches on, what our safety checks found (down to the file and line), the tools it needs with their install command, and its files.
- **Discover** searches skills.sh and GitHub together. It also has hand-picked packs, kits, and what's popular. Look-alikes of well-known packs are flagged.
- Adding a pack always goes through one review sheet. It downloads the newest release, pinned to its exact version, and ticks the suggested skills. It leaves out ones that would switch on in every chat or run their own commands, and says why.
- **Updates** checks the packs you added here, shows what changed, line by line, before you update, and lets you skip a release or pin a pack.
- A health notice points out broken links, missing tools and skills that try to switch on all the time, with **Fix it** where we can fix it for you.
- Removing a skill moves it to the Trash for 30 days.
- In a chat, a reply that used a skill says so. Its chip opens that skill's details. The **/** menu has **Manage skills**.
- Ctrl+K has Skills, Add a skill, Find a skill and Check skill updates. From the phone you can look but not change anything.

### Fixed in 6.19

- **Your work** shows your pull requests again: it asked GitHub for every list at once, which took too long and came back as an error (502).
- **Review with Claude**, and with both, works from a Codex chat that hasn't had Claude in it yet.
- **Skills** no longer refreshes over and over while chats are working, and Discover shows the newer lists from GitHub and skills.sh as soon as they arrive.
- **Skills** no longer says a skill is installed twice, or refuses to add the same version again, when your user folder has a short (8.3) name somewhere in its path.
- **Open Lite when the app starts** (Lite's Look menu) now works in the desktop app.
- In the new layout on a smaller window, a chat no longer sits beside an empty column where the side panel would be.
- **Latest** goes all the way to the end of a long chat, also when a chat opens there.
- The first-run tour points at your account wherever it is.

### Also new in 6.19 — Cursor Agent in Session Switcher

Turn on **Setup → Assistants → Cursor** and sign in with the Cursor account you use for development. Choose Cursor in **New chat** to work in a local project, select a model, and approve tools from the desktop or Lite.

Use **Rules and tools → Tools** to manage Cursor MCP servers. The project menu can open the folder in the Cursor editor. Cursor is also available in shared chats, queued tasks, routines, races, and Companion.

**Full access** runs Cursor without approval prompts. It’s the default when new Claude chats start in Skip all checks, and you can change it in Setup. Cursor subagents run commands and web searches without asking.

Cursor checks the selected account before a message, at most once every 30 seconds. Queued tasks wait for that account to sign in. Cursor’s file changes have See the changes and Undo, and its approvals show the exact command or file. Cursor chats stay inside Switcher: they don’t resume in a terminal.

## Earlier in 6.18 — Codex that recovers by itself, nothing left running behind, and a chime that stays a chime

**Codex recovers when it stops answering.** Codex could lose its connection to Session Switcher and keep running, silent. A chat then showed "Using Bash…" for a reply Codex had already finished, the messages you sent after it never arrived, and **Stop** only said Codex didn't answer in time. Now Session Switcher notices within seconds. It starts Codex again, and each Codex chat carries on: it shows what it missed of the reply it was in (or says it was cut off), then sends what you wrote meanwhile. Your chats and their history stay as they were. If Codex doesn't take a **Stop**, the chat offers **Restart Codex**, and pressing **Stop** again does the same. When a request times out, the chat now shows what Codex last said went wrong. A Codex kept running over the app's restarts for more than a day is started afresh the next time it isn't busy.

**Pictures open fitted to the window.** A picture with a long caption, such as a generated picture's prompt, could open huge and off to one side of the viewer. Now every picture opens fitted and centred, with its caption cut short on one line.

**The nightly self-check cleans up after itself.** At half past three each night, Session Switcher checks itself by running its own tests. On a Mac, a check that ran past its 40-minute limit was only partly stopped. Hidden browser pages and a test copy of the app could keep running for days, using the processor and chiming. Now the whole check stops at its limit, and when you quit or restart. Anything an earlier check left running is closed. The test copy also no longer reads your own chats.

**No more false self-check failures.** Four checks can only run next to the app's source code, so they failed every night in an installed copy and showed up in **Problems**. They're now skipped there.

**A chat elsewhere replies once.** A chat in a terminal, or in Claude's desktop app, counted as replying again whenever Claude Code added a line to its transcript. Claude Code adds several of these after each reply. The chime rang again and the chat came back as unread every few seconds. Now only a real reply counts.

**The chime never turns into an alarm.** However your chats behave, it rings at most once every 2 seconds, once per chat and reason in 15 seconds, and 6 times a minute. When a chat's partner asks for your OK, you get one alert, not two. With Session Switcher open in more than one place (the desktop window and a browser tab, or your phone), only one of them chimes: the one you're using. Pages that a program is driving, such as tests, make no sound at all.

**Less work while you're away.** The window's animations pause while it's in the tray or minimized. They also pause when you haven't touched it for two minutes and your chats are only waiting for you. The built-in browser stops drawing for a window you can't see. A finished chat's browser tabs close two minutes after it ends, unless you're looking at them. Claude accounts are checked again when their sign-in changes, or every half hour, instead of every 90 seconds.

**Quitting stops everything it started.** Quitting or restarting waits a moment for a project's run to stop, so its dev server isn't left holding its port. On a Mac, stopping a Gemini reply, a routine's command, or a Codex or Gemini subagent now also stops the commands it started. When you quit, anything that ignores being asked to stop is ended before Session Switcher closes.

**Settings survive a power cut.** Settings are written all the way to disk before they replace the old copy, so a crash can't leave them empty. Your Linear key and Gemini chat names are now saved the same safe way. After a laptop or phone wakes up, **Problems** no longer fills with "write after end" errors.

## Earlier in 6.18 — No terminal windows from Gemini, and a chat list that catches up after Windows starts

**Gemini no longer opens a terminal window.** With Gemini turned on, a Windows Terminal window could pop up every 15 to 20 minutes. It came from Antigravity checking for its own updates. Session Switcher now runs that check itself, out of sight, so Antigravity still keeps itself up to date without opening a window. Gemini subagents do the same.

**The chat list catches up after Windows starts.** When Session Switcher started with Windows, it could keep showing the chat list from its last start, days old, until you restarted it. That happened when a request failed while the PC's network was still coming up. Now the window tries again, at once when you open it, and reads the list again whenever its live connection comes back after a drop.

## Earlier in 6.18 — Accurate chat activity at startup

Saved Companion questions stay in Companion history when you relaunch Session Switcher. A change to a transcript file no longer puts an old conversation in **Active now**. The Companion sidebar count now says how many saved chats you have.

The hub shows **Checking chat activity…** while it loads the current list. If the check fails, it shows **Chat activity unavailable**. The next live update brings the counts up to date.

## Earlier in 6.18 — Keep chats in focus and review pull requests

**Keep a chat in sight.** Right-click a chat and choose **Keep in focus**, or use the focus button in its header. It stays above the scrolling list, even after it finishes or closes. The row shows what the agent is asking, which tool it is using, or what its latest unread reply says. The same selection appears in Switcher Lite and on your paired devices.

**Choose when to switch accounts.** If a chat is busy and you choose an account that is out of usage, the app asks two questions. Accepting the account warning leaves the timing choice open so you can wait for the reply, switch immediately, or press Escape to keep the current account.

**See what GitHub checked.** Open a PR in **Your work** to see the commit behind its checks, which checks GitHub marks as required, and which results are still pending. Review decisions, requested reviewers, unresolved threads, and the merge queue each have their own status. Review summaries and comments link back to GitHub.

**Keep your place during a review.** If a new commit arrives while you page through changed files, the inspector asks you to refresh. A failed refresh leaves the last successful read visible with a label. Chat links identify work started from the PR and label a branch match as a suggestion.

**Long chats scroll more smoothly.** When several replies contain pictures, the app updates them together. It keeps your reading position as new messages arrive or you switch chats.

**Retry model choices from Your work.** If a provider’s models are temporarily unavailable, use **Refresh** to check again. Choices that already loaded stay visible while the request runs.

## Earlier in 6.17 — A browser in the app, playtests with a goal, and a chat's account switched in place

**A browser built into Session Switcher.** Claude and Codex chats can now open web pages in the app itself, beside the chat, and use them: look, click, type, read the page as text, run a script, check the console and network. You watch as it happens (a ring shows where it clicked, and a line says what it's doing), and you can use the same tabs yourself at any time: sign in, click around, type. No Chrome, no extension, and no matching claude.ai sign-in: any chat on any account can use it, and its usage goes on that chat's account.
- **The browser button** in a chat's header opens it beside the chat (or over it, in a narrow window). It opens by itself the first time the chat's assistant uses it. Each chat has its own tabs; the one you pick is the one the chat uses next.
- **Sign in once.** Sign-ins you make in it (voyage.io, say) are kept for every chat, apart from your Chrome.
- **Page size:** Desktop, Laptop, Wide, Tablet or Phone (the last two act as a touch screen with a phone browser), from the bar or by the chat itself.
- **Keeps working out of sight:** tabs draw off screen, so a chat can carry on with the window in the tray. A page's own boxes (alerts, "Are you sure?") are answered inside it (Cancel, unless you say otherwise) and noted, never popped up over your screen. Downloads go to your Downloads folder.
- **Your Chrome too.** Chats still get Claude in Chrome (the extension) as well, for when you want your own Chrome and its sign-ins: it works when the extension is signed in to claude.ai as the same account the chat runs as. **Setup → Preferences → The browser chats use** chooses both (the default), just the built-in one (a couple of thousand tokens a chat cheaper), just your Chrome, or none.
- **In Plan mode** (or Codex's read-only) the browser only reads: it opens pages, looks and reads, but doesn't click, type or run scripts.
- Tabs nobody has used or looked at for 45 minutes close by themselves, and the app's own address can't be opened from a tab.

**Voyage, played as text.** On voyage.io the chat gets tools that read the story and play a turn without pictures: where the game is (the setup step, openings and characters, whether the action box is ready), the latest turns as text, **take a turn** (types the action, submits it, skips through the dialogue and waits for the turn to finish), skip dialogue, and **start a game** (past the mature-content notice, the opening by name, a saved character or a new one). Far cheaper and quicker than clicking through screenshots.

**Playtest.** A **Playtest** button on a Voyage world's project (and Ctrl+K → Playtest a Voyage world…, and **Playtest…** in a chat's ⋯ menu) starts a chat that plays your world in the built-in browser and writes a report.
- **A goal and the specs:** what it should find out (or a quick start: fights and companions, the opening, NPCs, quests, try to break it, a new player's first 15 minutes, check the latest patch notes), how many turns, the opening, the character, how to play (new player, careful, aggressive fighter, talker, chaos), desktop or phone size, whether to stop and ask when something looks broken, pictures of key moments, and what the report covers.
- **Who plays:** Claude or Codex, the account, model and effort.
- **Presets:** save a setup for a world and run it again in one click; the world's links (live, test version) are kept too.
- **The report** goes in the world's folder, under `playtests`, with the setup, the answer to the goal, bugs with the turn and the game's own words, rules not followed, and what to fix first.

**Switch the account a chat runs as.** Click the account at the top right of a chat to carry the same conversation on as another of your accounts (Claude or Codex), with how much room each has. While it's replying, choose **Switch when this reply finishes** or **Stop it and switch now** (your last message goes back in the box). In a chat where Claude and Codex work together, the other one keeps going.

## Earlier in 6.16: headless runs get a list of their own

**Headless runs, out of your way.** Chats a script or another agent starts (`claude -p`, the Claude Agent SDK, `codex exec`), like a pipeline of review runs, no longer fill Recent, Active now, your projects' lists or the hub. They're under **Headless runs** in the sidebar, the ones working first, and each project keeps its own folded away under its chats, like Done. A run that finishes isn't "your turn" and doesn't notify you; one that needs your OK still does.
- **The Headless runs page** (the sidebar, or Ctrl+K → Headless runs): every run, the ones working on top, with a filter and a folder picker. Tick several, or **Select all shown**, then **Mark done**, **Move to group…** (a new group takes them all) or **Back with my chats**.
- Opening a run here doesn't make it one of yours: it stays a run until you say otherwise. Right-click any chat for **Move to Headless runs** or **Back with my chats**.
- How it tells: Claude Code notes how each chat was started, and Session Switcher now remembers which chats it started itself. Runs from before this version that you'd already opened here stay with your chats; right-click one to move it. Imperial and Rebel keep runs among your chats, as before.
- **Setup → Preferences → Keep headless runs on their own list** turns it off. The Commander sees which chats are runs too.

## Earlier in 6.15: a PC check-up, the sidebar your way, chats that open where you left off, and word when your pull requests change

**PC check-up.** **Setup → PC check-up** (or Ctrl+K → PC check-up) looks at what's running and what's taking space on this PC: the programs using the most memory or CPU, any that have stopped responding, and space you can free (old temporary files, Session Switcher's own test leftovers, package caches, crash dumps, the Recycle Bin, big downloads you haven't opened in months). Claude says in a few words what each one is and whether it's safe to close or clear. Tick what you want gone and confirm; nothing happens before that.
- Programs are asked to close as their own close button would, so one with unsaved work can ask you first. **Force close** is a separate step.
- Windows' own processes, Session Switcher's, any Claude Code or Codex chat, and a terminal or editor one of them runs in can't be ticked. Each program is checked again right before it's closed.
- A download only goes to the Recycle Bin if the bin will take it. One too big for it is left for you to delete yourself.
- Claude is told each program's name, publisher and folder: never its command line or its window's title.
- Caches and temporary files are deleted for good (they come back as needed); downloads go to the Recycle Bin.
- Windows only, for now. A phone can look, but closing and clearing happen at the PC.

**The sidebar, arranged your way.** Drag a section by its heading (Pinned, Your projects, Active now, Recent, Groups) to put it where you want it, or right-click a heading: move it up, down, to the top or the bottom, or hide it. Drag the sidebar's edge to make it wider or narrower; a double-click puts it back. It's kept on this device, and **Put the sidebar back as it was** undoes it all. Imperial and Rebel keep their own sidebar.

**Pick up where you left off.**
- A chat opens where you were reading, even after a restart or a resized window. **Latest** still jumps to the end.
- A chat with an unsent message shows a **Draft** label, and **Ctrl+K → Chats with drafts** takes you back to it, drafts from your other devices included.
- Your work opens on the filter you left it on.

**Word when your pull requests change.** Checks failing or passing, an approval, changes asked for, new review threads, a merge it did by itself, and someone asking you by name for a review: a notice with a button to the PR in Your work, a notification while the window is in the background, on your phone if it's paired, and on the welcome-back card. GitHub is looked at every few minutes. **Setup → Tell me when my pull requests change** turns it off.

**Shorter Slack posts.** About twenty words and the link: what the change does, and nothing to pad it. **Copy and open Slack** copies it and opens your team's channel (it asks for the channel's link once).

**More to read on a laptop.** On a short window, a chat's header and the Claude–Codex bar take less height, so about a quarter more of the conversation shows.

- After an update, your chats come back by themselves even when the installer takes a few minutes.
- A dialog that's laid out wrong (two scroll bars, something spilling out of it) is noted in **Setup → Problems**, with Ask Claude to fix this.
- **Fixed:** Your work's **Open a pull request** cut a pasted link off at 40 characters.

## Earlier in 6.14: Slack posts for your pull requests, Setup that scrolls smoothly, and a keyboard that stays in the chat

**A Slack post about a pull request, written for you.** When a PR needs a review, or you want people to know about it, **Slack post…** writes a few plain sentences with its link, from the PR and the chat that did the work. Choose **Ask for a review** or **Let people know**, add anything it should say (who should look, what to look at first, by when), change what you like, and **Copy** it into Slack. Nothing is sent from the app.
- **Where:** a pull request in Your work, in Pull requests, under This work in a chat's side panel, or type **/slack** in a chat (with what it should say after it, if you like).
- **In a Claude chat,** ask for a Slack post about the PR and the chat writes one itself, with everything it knows, ready to copy (the session-switcher:slack-post skill).

**Setup scrolls smoothly.** Scrolling Setup's options could give the sheet a second scroll bar, slide its title off the top and leave a blank space underneath. Now only the sheet scrolls, and its jump list (or the new layout's tabs) stays at the top, whole. Subagents and Ctrl+K's list had the same fault, and are fixed too.

**The keyboard stays in the chat.** With a chat open, Tab and a screen reader no longer wander into the page underneath it, or into the sidebar when the chat covers it; the new layout's sidebar beside a chat can still be reached. On a phone, the list of open chats can only be reached once you show it. A chat you're only watching gets the focus too, and **Skip to the conversation** takes you there.

- **Fixed:** reopening a Codex chat straight after stopping it could say the chat was gone.
- **Fixed:** Rules and tools' text box had no name for a screen reader.

## Earlier in 6.13.0: one connected workspace, answering from anywhere, chats that know their work, one way to start anything, and a new layout to try

**Answering is the same everywhere.** A request to run a command or change a file looks and works the same on the hub, in the chat and on your phone. It shows what it wants, why it's asking, and exactly what Always allow would let through from now on.
- **Allow once, Always allow, Deny.** Deny can carry a note telling it what to do instead, everywhere. When Claude Code suggests No as the safe answer, Deny is the one that stands out.
- **It answers the request you're looking at.** If that request was answered somewhere else meanwhile, it says Already answered instead of answering the next one. A failed answer keeps its buttons working and says why.
- **Simple questions can be answered right on the hub card**, and "+N more waiting" shows when there are several.

**A chat knows its work.** A chat's side panel starts with **This work**: the Linear issue it's for, its pull request with checks and review, the branch, what started it (a routine or a queued task) and the other chats on the same work, each one click away. An issue now keeps every chat started for it (planning, the work, a review), and Your work lists them. A pull request found only by the branch a chat is on says so.

**One way to start anything, on the model you want.** New chat, Your work, a pull request's actions, Queue a task, Race and Split, Routines and "Do this later" offer the same choices in the same words:
- **Who:** each Claude account or whichever has the most room, each Codex account, Gemini.
- **Model:** as last time, Quick, Balanced, Deep or Max, or any model it has, with its effort.

What that means in each place:
- **New chat** can start on any model and effort, and remembers your pick for each project. A project's own New chat now offers Gemini too, and the full New chat.
- **Race:** each side runs on its own model.
- **Queued tasks, "Do this later" and routines** start on the model you picked. For queued work, "most room" is decided when it actually starts.
- **In a chat** nothing is taken away: the model in the message box, Ctrl+K → Switch model…, /model and /effort all switch it. The Model line in the chat's side panel now opens the same picker.

**Setup you can find.**
- **Ctrl+K:** type what you need (1Password, AWS, worktrees, This PC, GitHub, Linear) and land on the exact row.
- **Setup** lists This PC and your connections near the top. Getting started covers GitHub, Linear and 1Password.
- **The Setup button** shows a dot when something needs fixing.
- **Subagents and Switcher Lite** have a place in Setup.
- **On a phone**, Setup says what can only be done at the PC.

**No dead ends.**
- Empty menus and pages say what to do next.
- Errors stay findable in Setup → Problems, with Try again.
- A race shows its card once it starts.
- Connections says which project's tools it lists.
- A shared picture that couldn't be sent is kept.

**Queue a task can wait for something new to come in** (a Slack channel, or a command's output). It hands over to a routine, with what you wrote already filled in.

**Try the new layout** (Setup → Appearance):
- The sidebar stays beside a chat, so the hub, Your work and your projects are one click away.
- The hub keeps to what needs you and what's running.
- Setup's options come in tabs: Health, General, Assistants, Connections, Devices, Companion and About.

It's for the main themes. Imperial, Rebel and the other theme families keep their layout.

- **Fixed:** the hub could answer a different request from the one its card showed if the waiting list changed meanwhile. Switcher Lite's keyboard answers had the same gap.
- **Fixed:** Always allow saved its rules even when Claude Code said not to offer Always for that request.
- **Fixed:** a note typed for one request's Deny could carry over to the next request.

## Earlier in 6.12.3: chats that look the part, with pictures that fit, a roomier message box, and calmer labels

**Pictures in a chat fit.** Screenshots and pictures you send, and ones a chat makes or opens, show whole, in their own proportions, in a frame that fits them. No more empty black strip beside a small preview. Wide screenshots get room to be read, several pictures wrap to fit a narrow chat or a phone, and a picture is never stretched or cropped.

**Replies are easier to read.** Paragraphs keep a comfortable line length in the main themes, while code, tables and pictures still use the full width. Long file names wrap instead of being cut off, and the "getting full" warning keeps its text clear of its button.

**The message box has room.** What you type now sits 20px from the edges (16px on a phone), lined up with the buttons and the hint below. It no longer sits in a tight box of its own; the whole card shows that it's active.

- **Stop and Send (or Queue) stay together at the right.** With two or three models and long model names, the model chips wrap among themselves rather than pushing Send onto a line of its own. Attach and Prompts become icons when there isn't room for their names.
- **Removing an attachment** is easier to hit, and can't open the picture by mistake.
- **The hub's quick replies** and a task's editable steps get the same roomier, single-frame treatment, as do the search boxes (Ctrl+K and Your work).

**Calmer labels.** Section labels in the side panels ("Active now", "Images it made", "Files changed") read as ordinary words instead of spaced-out capitals.

Imperial, Rebel, the anime and glam themes and your own Theme Studio worlds keep their own look.

## Earlier in 6.12: a new look, Studio, eight themes with one colour for each model, and a calmer, quicker app

**Studio.** The standard themes have a new, modern look: one clean typeface (Inter) everywhere unless you pick your own, softer corners, layered surfaces with a fine edge and a soft shadow, and one focus ring. Cards share the width instead of leaving gaps, the message box is one big soft card, and the side navigation uses clear pills. Imperial, Rebel, the anime and glam themes and your own Theme Studio worlds keep their looks.

**Eight main themes.** Setup → Appearance:

- **Light** and **Dark** for every day, plus **Paper** (ink on warm paper), **Midnight** (deep navy) and **Sage** (muted moss).
- **Signature darks:** **Gold** (black lacquer and champagne gold), **Garnet** (oxblood and gilt) and **Crema** (ivory on dark roast).
- The app now **follows your device**: pick one theme for light and one for dark. If you were on the old default (Crimson), you move to Light and Dark once. Crimson and every other theme are under **More themes**, and Ctrl+K → **Change theme…** lists them all.

**One colour for each model, in every theme.** Claude is clay, Codex is graphite and Gemini is blue, always with a name or logo too. Status colours never borrow them: gold for "Needs your OK", the theme's own accent for work in progress, olive for done and a crimson of its own for errors. Every main theme is checked for contrast and for the commonest colour blindness.

**Notifications stack.** Up to three show at once, so a new one no longer wipes out an **Undo**. Point at them to spread them out, swipe down to dismiss, and press **F6** to reach their buttons from the keyboard. Slow actions (merging a PR, a fix on This PC) show a loading notice that turns into done or failed.

**Ctrl+K finds more with less typing.** Loose matches ("nc" finds New chat), the things you pick most come first, and some items open a list of their own: **Change theme…**, **Switch account…** and, in a chat, **Switch model…**. Backspace on an empty box goes back.

**Chats show what's happening.** A running step shows how long it's been going, a subagent's step says which one and its model ("scout · Haiku, low"), and thinking folds away once the reply moves on.

**Usage numbers roll** to their new value instead of jumping.

**On a phone,** menus and sheets open along the bottom again and can be dragged down to close.

- **Fixed:** errors were drawn in nearly the same colour as Claude's replies in dark themes.
- **Fixed:** dialogs now give focus back to the button that opened them, and the page behind a phone dialog no longer scrolls.

## Earlier in 6.11: subagents on the model you choose, Codex and Gemini as subagents, Latitude's read-only tools without asking, and weekly Fable usage

**Subagents.** When a chat hands part of a job to a subagent (a search, a review, a check), you now choose what it runs on. Open **Subagents** in the sidebar or Ctrl+K:

- **Defaults** for any subagent: one for Claude chats, one for chats started from Your work, and one for Codex chats.
- **Your subagents**, each with a name, what it's for, the assistant it runs on (Claude, Codex or Gemini), its model and effort, and whether it can change files. It starts with a fast **scout** for look-ups (Haiku, low effort), a **reviewer** (Opus, high effort), a **builder**, a **verifier**, and a **codex-reviewer** for a second opinion from another model family. Change or remove any of them.
- **Claude chats** get all of them. A Codex or Gemini subagent hands its job to that assistant, on the model and effort you chose, and brings back the answer. Gemini runs tidy up after themselves, so they don't fill your chat list.
- **Codex chats** get the Codex ones as Codex's own subagents, each on its own model and effort.
- **Ask in words**, in any chat: “do the searches on Haiku, low effort”, “have Codex review it”.
- **Your work** has a Subagents choice beside the assistants' defaults, for its PR and issue chats.

**Latitude's read-only tools run without asking.** Tool calls that only read (Datadog, Athena and Sentry searches, GitHub look-ups) no longer stop for your OK in Claude or Codex chats. Ones that change, send or run something still ask. Turn it off for either in **Setup → Claude** or **Setup → Codex**.

- **Fixed:** Codex chats couldn't use Latitude's tools at all: Codex's request to approve each call went unanswered and the call failed. Reads now go ahead, and the rest show the usual Allow and Deny.

**Your work.**

- Pull requests show their checks (✕ failing, ◌ running, ✓ passing) and review state in the list.
- When a chat is working on a PR or its issue, the row says so (**Chat working**, or **Needs your OK**), and the PR's details open with a banner that takes you to it. A new **With a chat** filter lists them, the ones waiting on you first.
- PR descriptions, issue text and review comments are shown formatted, not as raw markdown.

**Weekly Fable usage.** Account cards, the account chip and the chat header show **Fable this week** when your plan has a weekly limit for it, with its reset time.

**This PC, on Your work** (Windows, Latitude's repo):

- **1Password (AWS and feedback saves):** Latitude's local tools reach AWS through the 1Password tokens in .env.local, so nobody needs an AWS user of their own. **Install 1Password…** installs the 1Password app and its CLI; then **Fill from 1Password** reads the tokens from your vaults, writes them to .env.local (and any worktree's copy), and checks 1Password accepts them. Once it does, **Test AWS access** checks the whole way in a chat.
- **Worktrees:** choose a folder for new worktrees outside OneDrive, which slows installs a lot. Chats are told to install new worktrees with `--copy`: Windows allows only 1,024 hard links to a file, and the default install fails after many minutes with “UNKNOWN: unknown error, link”.
- **Build tokens** now lists only Turbo's and Expo's. **Fixed:** an empty line in .env.local could count as filled in.

## Earlier in 6.10.0: defaults for Claude, Codex and Gemini, a new chat about any PR, and Latitude's repo set up right on Windows

**Defaults, on Your work.** Pick the model Claude, Codex and Gemini each use, and the effort for Claude and Codex, from dropdowns of what each one offers, so a name can't be typed wrong. Every chat started from Your work uses them: fixing comments or checks, a review, validating, a handoff, planning or starting an issue, bringing a branch up to date. The menu that asks who should do it says what each will run with, and the choice is kept on this device. Leave one on Default to use that assistant's own. Gemini's effort is part of its model's name, so it has one dropdown.

- **Cross-model review** picks from the same dropdowns now, for Claude and Codex, starting on your defaults.
- Gemini is in Your work's menus beside Claude and Codex, when it's set up.

**A new chat about a pull request.** **New chat…**, beside a PR's buttons (also in More… and Ctrl+K), opens a chat in your copy of the repo with Claude, Codex or Gemini, on your default, with nothing asked yet. The PR's number, title, link, branches, open threads and failing checks are ready in the message box, for you to say what you want.

**This PC, on Your work.** A line under the defaults says whether your clone of Latitude's repo is set up the way its Windows guide asks (docs/developer-setup/local-windows-setup.md). Open it for the list: Node's version against .nvmrc, long file paths, symlinks, git hooks, dependencies against yarn.lock, the secrets for running the app here, and Turbo's cache. **Fix** does the safe one-liners here (long file paths, Gemini's notes). **Fix in a chat…** asks the assistant you choose to do the rest, following the guide, on this PC only, without committing or pushing. **Open .env.local** opens it in Notepad for the values from Latitude's 1Password.

**Windows notes in every chat in Latitude's repo.** Claude and Codex chats there are told what differs on Windows: pushes skip the GraphQL check, never regenerate the schema here, run the shell scripts with Git Bash, rename by letter case with `git mv -f`, keep LF line endings and forward-slash paths, and use the Node version in .nvmrc. Gemini can't be told per chat, so **This PC** can write the same notes into a local GEMINI.md that git ignores.

**Pushes from Latitude's repo on Windows** no longer stop at its GraphQL check. It can't run on Windows: it can't start its tools there, and Windows loads the schema's files in a different order. GitHub still runs the real check on every PR, and it blocks merging. To keep the local check anyway, set `GRAPHQL_FRESHNESS_SKIP=0`.

**Chats keep moving while you work somewhere else.** With Session Switcher open on a second monitor, replies, steps and spinners now keep updating while you're in another window, instead of pausing until you click back in. It still rests while minimized, and when it's been untouched for a while with nothing working. To save power instead, turn off **Setup → Keep chats live in the background**.

- **Fixed:** a reply, step or approval that arrived while the window was holding still could stay invisible until you clicked back into it. It now shows at once, whichever way the setting is.

## Earlier in 6.9.0: a clearer workspace for issues and pull requests

**Your work** now has a searchable list and board, a **Needs you** filter, repository filters, and a detail panel. Linear still uses your Linear identity, so issues assigned to you include their linked PRs even when a teammate opened them.

- Read an issue, its comments, or a PR’s review threads and failing checks inside the workspace. **Plan this issue** investigates in a read-only chat; **Start & draft PR…** implements it and opens a draft through the repo’s workflow.
- **Cross-model review** bundles the team’s `cross-model-pr-review` skill. Claude reviews in one persistent session; Codex checks each finding and makes useful fixes. Add your own instructions and optionally choose Claude’s model and effort. It uses CLI defaults otherwise, with no fixed round limit.
- Find the skill in Ctrl+K or type **/cross-model-pr-review** (also **/cross-review**) in a chat. **/work** opens your workspace. Paste a GitHub PR URL or Linear issue ID into Ctrl+K to open it directly.
- **Make this my start page** opens Your work when the app starts. Turn it off from the same button. Direct chat links and restored chats still take priority.
- The PR overview brings together approval, required checks, unresolved threads, and GitHub’s merge state. Requested reviews stay visible while CI runs. Required and optional checks have separate lists; successful optional checks fold away. Latitude’s secrets gate is clearly distinguished from typecheck and build validation.
- **Files** opens a wider review view with the work queue alongside it. Browse changes by monorepo package, read patches, and switch files with a compact picker on a phone. Branch, base, and revision stay visible. A changed revision asks you to refresh before continuing; merging also checks that the PR still matches the revision you inspected.
- **Validate changes…** starts a focused package-validation chat without editing tracked source or pushing. **Prepare handoff…** drafts human review notes with revision-specific verification evidence. Choose Claude or Codex from the PR or use Ctrl+K while a PR is selected. These commands follow the repository’s current instructions.
- **Review journal:** PR actions leave a link to their chat and the revision they started on. Record the checks, findings, and limitations as a result. Earlier revisions keep their own evidence; new commits never inherit an old pass. Notes can be edited or removed and survive app restarts. **Prepare handoff** includes the saved notes with their revisions, distinguishing recorded claims from verified results. Saving a note does not post it to GitHub or Linear.
- A wider **Review brief** puts the change beside its merge requirements, with numbered shortcuts to the files, feedback, and journal. Details remember your preferred width. A compact heading and tabs stay in view as you read, and opening a tab brings its content forward.
- **Pull requests** now opens the same workspace from the hub and Ctrl+K. Follow the linked Linear issue and return to the PR without losing your place.
- PRs are only labeled **Ready to merge** when GitHub reports an eligible merge state, the PR is approved, threads are resolved, and required checks are satisfied. Incomplete check and thread summaries cannot claim readiness.
- A compact summary strip, ruled lists, and a details column put more work in view. Use **↑ / ↓** to move between rows, **Enter** to open one, and the details panel’s previous/next buttons to work through the filtered queue.
- Refined default-theme navigation, typography, dialogs, and chat controls, with precise corners and clearer selection markers. Light mode, phone layouts, and interface sizing are supported. Imperial and Rebel keep their own appearance.
- A shared workspace frame keeps **Your work**, **Connections**, and **New chat** reachable above scrolling projects and conversations. The header names the current page; account details open on demand, with the limiting allowance still visible. Hide the desktop sidebar for more room and restore it from the same header control. This preference stays on the device.
- Chats show where **Back** will take you, expose **Files & output**, and label **Send**, **Queue**, and **Stop** in words. Returning to the workspace leaves the conversation running. On phones, navigation closes with consistent keyboard focus and state.
- **Search and commands** puts actions for the current chat or selected PR first, followed by destinations. Tab stays inside the command palette, and Escape returns to the control that opened it.

## Earlier in 6.8.1: Your work, your Linear issues and pull requests on one page, with what's next for each

**Your work, in the sidebar (and Ctrl+K → Your work).** One page to work from: the issues assigned to you in Linear and your pull requests on GitHub, in columns.

- **To do:** your Linear issues that haven't started, most urgent first. **Start…** opens a chat (Claude as any of your accounts, or Codex) in your copy of the repo, with the issue's description and comments. It makes a branch for it under your GitHub name, finds the cause, tells you its plan, fixes it, and opens a draft pull request the repo's way (in Latitude's repo: its PR workflow, template and the issue's ID in the title).
- **In progress:** issues you've started, with a button back to their chat.
- **In review:** your pull requests, and the ones linked to your Linear issues whoever made them. Each says what's next ("2 comments to address", "Checks failing", "Approved: ready to merge") and has the button for it: **Fix the comments…**, **Fix the checks…**, **Ready for review**, **Merge…**. More… has **Bring it up to date** (merges in its base, in a chat), **Ask for a review…** (from your team's list in Latitude's repo), **Ask for a preview** (Latitude's live copy) and the details.
- **Waiting on you:** other people's pull requests asking for your review, with **Review it…**.
- **Merged this week,** underneath.
- **Merging is GitHub's way:** squashed, now or by GitHub as soon as it's approved, its checks pass and its threads are resolved. Anything that changes a pull request asks first.
- **Linear and you:** the first time, it asks which Linear person you are (Latitude's repo keeps a shared key for its agents, so Linear can't tell). Or give it a Linear API key of your own. Linear is only read here; the chats do any writing.
- **On your phone,** what needs you comes first.

**Pull requests' details** say where each one stands for merging, and which of the checks GitHub requires have passed. Pull requests linked to your issues that someone else made open there too.

## Earlier in 6.8.0: Connections and pull requests, your home PC from your laptop, Claude's own commands in the / menu, and Gemini's usage

**Connections: sign in to tools like Latitude's, for every account, without a terminal.** A tool (MCP server) like Latitude's asks you to sign in once for each account: every Claude account keeps its own sign-in, and so does Codex. Chats here couldn't run Claude Code's own `/mcp` sign-in, which needs a terminal to type in. Now Session Switcher does it, through Claude Code and Codex themselves.

- **In a chat:** when one of its tools needs you, a card says so. **Sign in to latitude** opens its page in your browser; approve it there, and the tools load in that chat right away, no restart. The account's other open chats connect again by themselves.
- **Type /mcp** (or ⋯ → **Tools and sign-ins**) for the chat's tools: which are connected, how many tools each has, and a button to sign in or connect one again.
- **Every account at once:** Ctrl+K → **Connections** lists each tool against each Claude account and Codex: signed in, or a **Sign in** button. **Sign in everywhere it's needed** goes through them one after another; if your browser is signed in already, each is a click. A tool Claude has and Codex doesn't is **Add to Codex** away.
- **From your phone:** the sign-in page opens on the phone. Afterwards the phone's browser lands on a page that won't load (it was meant for the PC): copy its address into **Signing in on another device?** and the PC finishes the sign-in.
- **GitHub, too.** Connections shows who's signed in to GitHub (through `gh`, which Claude and Codex also use to push and make pull requests). **Sign in to GitHub** shows GitHub's one-time code right there, with a button to copy it. With more than one GitHub account, switch between them.

**Pull requests: yours and the ones waiting on you, and Claude or Codex to review, fix and make them.**

- **Ctrl+K → Pull requests,** or the hub's new **Pull requests** section: your open pull requests, the ones waiting on your review and the ones assigned to you, across GitHub, as whoever is signed in to `gh` on this computer.
- **Open one** for its checks (passed, failing, still running), its reviews and who it's waiting on, its open review threads, its preview (Latitude's pull requests), and the chat that made it.
- **Review it…** with Claude (as any of your accounts) or Codex. The pull request's code is fetched into your copy of the repo without touching what you have checked out, and the review follows the repo's own review guide. Nothing is posted to GitHub unless you ask for it in the chat.
- **Fix the comments…** and **Fix the failing checks…** on your own pull requests: the open review threads (or the failing checks, with how to read their logs) go to the chat that made the pull request when there is one, since it knows the work, or to a new chat. It works on the pull request's branch, in a separate worktree if your folder has other changes, and pushes there.
- **Make a pull request from a chat:** type **/pr** (with a ticket or "draft" after it, if you like) or choose ⋯ → **Make a pull request**. The chat commits its work on a branch, pushes it and opens the pull request, following the repo's own PR instructions and template. In Latitude's repo that means a pull request to `internal` with its Linear link and Human Review section.
- **One project's:** right-click a project that's in git → **Pull requests**.

**Your home PC, from your laptop. New, and off until you turn it on.** Take your laptop away and keep working: on your home PC while it's on, and on the laptop's own copy when it isn't. It's all in **Setup → Your home PC**.

- **Nothing is on until you turn it on.** On the computer you leave at home, tick **This is my home PC**. On the laptop, open **This is my laptop** and pair. A computer that does neither is left exactly as it was.
- **Pair once.** On the PC, turn on **Phone access**. On the laptop, **Find my PC** looks for it on Tailscale; then type the code from the PC's **Setup → Phone access**.
- **Your PC in the laptop's window.** Every chat, project and account, run on the PC with its storage. The title says "your home PC", and the tray icon's menu switches between it and the laptop. This works between a Windows PC and a Mac too.
- **When the PC stops answering** (an update restart, a power cut), the window switches to the laptop's own copy by itself and says so. When the PC is back, **Send my work and switch** takes what you did on the laptop back to it.
- **A copy on the laptop.** **Copy everything from my PC** brings your projects, your Claude, Codex and Gemini chats and settings, and Session Switcher's own, into the same folders, so every chat opens there too. The PC only allows it while **This is my home PC** is on, and only someone at the PC can turn that on. Sign-ins stay on each computer: sign in on the laptop once. Copying again only brings what changed. Big files that changed again (Codex's history) wait for a full copy at home.
- **What the copy needs.** Both computers the same kind (two Windows PCs, or two Macs), and the same user name on both: chats are kept under their folder's full name, so with a different user folder the projects still come over but the PC's chats won't open on the laptop. It tells you before the first copy.
- **Nothing is deleted, on either side.** A file changed in both places keeps both versions: the laptop's goes beside the PC's as "name (laptop)".
- **A drive the laptop doesn't have** (the PC's D:, say) is kept in a folder under the same letter, so its paths still work.
- **A home PC left on by itself keeps going.** With **This is my home PC** on, if its server stops again and again it keeps trying, instead of waiting for someone to click OK.

**Type / in a Claude chat to run Claude Code's own commands.**

- **Your skills and commands, and the project's own, are listed first,** each with a line on what it does and what it takes. They come from `~/.claude/skills`, `~/.claude/commands` and the `.claude` folder in the chat's project (those are marked **This folder**). Your prompts follow, as before.
- **Type a few letters to narrow it,** by name or by a word of the description. **Tab** or a click puts `/name ` in the box: add what it takes and send, and Claude Code runs it.
- Claude chats only, and when the message goes to Claude itself.

**Gemini's usage, like Claude's and Codex's.**

- **How much of your Google AI plan is left, with reset times.** Gemini's 5-hour and weekly limits show in the top bar's account menu, on the hub's Gemini card, and in a Gemini chat's usage chip, the same way as Claude's and Codex's. It comes from Antigravity's own `/usage`, which answers without a turn: checking spends nothing and leaves no conversation.
- **Claude and GPT in Antigravity have their own limits,** shown in the Gemini card's details.
- **It stays current by itself:** every few minutes while the app is open, a moment after each Gemini reply, and with **Check usage**.

**From Ryan (pull request #7).**

- **Claude in Chrome in chats.** Claude chats start with Claude Code's `--chrome`, so a chat can use the Claude in Chrome extension when it's installed. To turn it off, set `"chromeInChats": false` under `prefs` in `accounts.json` (in the app's data folder) and restart the app.
- **A model you pick becomes the default across projects,** for each assistant.
- **Gemini through an API key** (`gemini.apiKeyFile` in `accounts.json`), beside Antigravity's sign-in. A key has no plan, so no usage is shown for it.
- **CLAUDE.md in extra accounts links to the main copy** where links can be made, so it isn't loaded twice in every chat.
- **On a Mac or Linux, a restart or update no longer ends your chats:** a small keeper process holds them and hands each to the new copy. Windows starts chats directly, as before.
- **Switcher Lite:** every chat's tokens on a Tokens page, a Quick project for small one-off chores, search inside chats, **Keep it working until…**, a warning when two chats change the same file, videos and music in chats, and phone fixes.

## Earlier in 6.7.0: Companion, ask anything, over anything, with your own subscriptions

**A quick helper for your own questions, over a game or anything else.** Turn it on in **Setup → Companion**.

- **Alt + Q brings up a small, flat panel from anywhere.** Ask, read the answer, and **Esc** puts you straight back in your game. It's usually answering within a few seconds, because its chats carry none of your settings or tools. (On a Mac it's Control + Q.)
- **Alt + Shift + Q does the same with a picture of your screen,** so you can just ask "what is this?" **Look at screen** in the box does it too. It sees your screen only then, and you see the picture before it's sent.
- **Capture just what matters.** The arrow beside **Look at screen → Choose a region** lets you select an area on a frozen screen. Confirm with **Enter** or cancel with **Esc**. You review the crop before sending it.
- **Filed by game, with earlier questions close by.** Click the game name in the panel to find and reopen earlier conversations. Returning tomorrow keeps the conversation; **+** starts a new one. Each chat keeps its own unfinished message and pictures.
- **Notes that follow you across assistants.** Save your build, progress and spoiler preferences in **Game notes**, or your general preferences in **Personal notes**. They go with a conversation's first question, and again whenever you change them, whichever assistant answers. You can inspect, edit or clear them from the panel or Companion's page.
- **A place of its own in the app.** A **Companion** page with your games and General down the side and the whole chat beside them, and a short section on the hub. It's the same conversation in the box and on the page, so you can move between them.
- **Move it, size it, pin it.** Drag its top to move it, drag its edges to resize it, and the pin keeps an answer on screen with clicks going through to your game. **Panel background** in Setup controls transparency; the panel starts solid.
- **Every model, by name, in one click.** The model button opens Claude's Opus and Fable, Codex's newest GPT-6 models and Gemini's, with Sonnet, Haiku and the rest under **More models**, and the effort below. Another of the same assistant's models carries on the same conversation. It starts on Opus at medium effort, remembers what you choose, and Claude uses whichever account has the most left.
- **It can only look things up.** It can search the web and read what you show it. It can't touch your files, run anything or use your tools. A game in true fullscreen may not show the box: borderless windowed works.
- **The keys can be changed,** by pressing the ones you want. If another program has one, Setup says so and offers others.

## Earlier in 6.6.1 and 6.6.2: links to files and folders go to the right place, and Codex's and Gemini's models can be chosen again

- **A chat's links go where they should.** Claude is now told to link every file and folder by its full path. And when a chat only names one ("site-deploy.zip, in Documents\My Site"), clicking it finds it: in the folders that chat pointed to, in the chat's own folder however deep, then in Documents, Desktop and Downloads, OneDrive's included. If there are several, it asks which. It used to look only in the chat's folder and say there was no such file.
- **A partner's model picker opens.** In 6.6.0, pressing Codex's or Gemini's name a second time, or a partner's tab in the picker, said "compEntry is not defined" and showed no models. Each assistant in a chat now has its own working tab, under its own name; the tabs of the others all said the chat's own assistant.
- **A held message comes back in Switcher Lite.** A message interrupted while waiting its turn hit an error instead of returning to the box, with its pictures.
- **Carry on when it's back** says "Your usage is back" if the chat's busy when the time comes; that hit an error too.

## Earlier in 6.6.0: chats that keep working while you sleep, a board for your pictures, chats side by side, and a hub that's easier to get around

**Leaving it to work**

- **Keep it working until a time you choose.** For the long job you leave running: **Keep it working until…**, in a chat's **⋯** menu, and when it goes quiet it's told to carry on. In a crew, each is told by itself, caught up on what the others did, so one on a long job doesn't hold up the rest. It leaves alone anything that needs you. Out of usage, it moves to your account with room, or waits for the reset. It stops at the time, when nobody has anything left to do, or when you press Stop, and the hub says in the morning how it ended.
- **Move a chat to your other account before it runs out.** **Carry on as…** in a chat's **⋯** menu: the same conversation, on the account with more left.
- **Changes, on a project's page:** what each reply changed, in every chat there, by day, with **See the changes** whether the chat's open or not, and a box to narrow it to a file, a chat or one of the crew. It's how to see what happened while you were away. The Commander can ask for it too.
- **"Changed N files" and Undo work in folders that aren't in git.** Most projects had neither. The app now keeps its own copies of their text files, outside the project; pictures and big files aren't covered, and it says so. Very broad or huge folders are skipped, and a slow first look doesn't hold up your message.
- **Two chats changing one file at once** are noticed, whichever assistants they are: a card on the hub, a ⚠ in their headers, and **Side by side** to look. One after the other isn't a warning.
- **Several chats at once:** **Message several chats** sends the same message to each you tick, from `Ctrl+K`, a group or a project, and **Stop what every chat is doing** does what it says.

**Your pictures and documents**

- **The picture board.** A project's **Gallery** is now made for going through what an agent drew, even 20,000 pictures: its folders down the side with how far you've got, small copies that scroll, `K` to keep, `R` to redo with a note, side by side with another version, and **Send the redo list** to a chat. A picture that's made again comes back by itself, showing what you'd asked for, and the hub tells you. **Find a picture by name** looks in every folder, **Put copies of what's kept in a folder** gets them ready to share, and **Copy what's showing as one picture** puts a sheet of them, with their names, on the clipboard.
- **Notes on a document.** Select a passage in a file and press `N`, then hand all your notes to a chat at once, each with what it's about. A long document has **Contents**, its headings a click away, a link to a heading now goes there, and ‹ › (or ← →) steps through a project's documents. `Ctrl+F` finds in the file, **Look inside every file** finds words across the project, and **Open in your editor** opens a file of words in your own program.
- **Memory, on a project's page:** what Claude has noted for itself about the project, which it reads at the start of each chat. You could only see how many there were. Now you can read them, and **Forget** a wrong one (it's set aside, and can come back).
- **Your site beside the chat.** **See it beside the chat** on a `.html` file (nothing to start), in **Run the project**, or on a `localhost` link. It reloads when a reply changes something, and has a phone width.

**Getting around**

- **The hub, with less to scroll through.** One list of projects in the sidebar, with a filter and buttons for each assistant. **Active now** says what each open chat is doing, in words. A row of links under the headline jumps to each section, and every section folds. Accounts are compact, with their details a click away. It's about a third of the height it was. Imperial and Rebel keep their own sidebar and page.
- **New chat, from anywhere.** `N`, or **New chat** in the top bar: any project, any assistant. It remembers who you last started with in each project, **Most room** picks the account with the most left, and **Together with** brings the others in from the start.
- **Chats name themselves.** After a chat's first reply, Claude's smallest model gives it a short name, so your lists say what each is about instead of its first words. A name you've given a chat is never changed. Setup can turn it off, and **Name them** there does the same for your older chats.
- **Two chats side by side.** The ◫ in a chat's header, or `Ctrl`+click in the list, puts another chat beside it in the same window, the whole chat with its own message box. A window at least 1,900 wide has room for three.
- **A chat's ⋯ menu you can see all of.** It was thirty items, taller than the window, with Stop off the bottom. Now it's what you use most, and the rest one click in. `Ctrl+K` still finds everything.
- **A project's page has less above its chats:** its tabs and new-chat buttons share a row, and its top says what's open there and, in git, its branch and what isn't committed. The project's name over a chat's title goes to that page, and **See everything it changed**, in a chat's side panel, puts all of a chat's changes in one place.
- **Search every chat now looks inside Codex's and Gemini's chats too.** It only read Claude's before, and half of a busy list can be Codex's. What a partner said is found under the chat it belongs to. The first search starts reading them in the background, and says how far it's got. The Commander can search the same way. And opening a long chat from a search now loads earlier messages to find the words: **Find** used to look only in what was showing, and said "No matches".
- **Gemini chats are Gemini's everywhere.** A Gemini chat's ⋯ menu offered Claude's accounts and copies that couldn't work, clicking its title said "not found", and its Open button went by Claude's sign-in. Now it has its own menu, **Resume in a terminal** through Antigravity, its details, sub-sessions in Gemini, and it's on **Your day at a glance**. Prompts can run in Gemini too, and a new project can start with it.
- **↑ in an empty message box** brings back what you last sent, as in a terminal.
- **One set of rules and tools for all three.** **Rules and tools** has Gemini in it now: in a project it reads `AGENTS.md`, so a save reaches all three, and for every project it gets its own file. Its tools show beside the others', and **Add to Gemini** copies one across.
- **Easier to read, outside the hub too.** Nothing to read under 11 pixels in chats, menus and dialogs. On light themes Gemini's name was almost invisible; now it isn't. Small buttons are easier to hit, and a checkbox in a dialog shows when the keyboard is on it. Imperial and Rebel stay as they are.

**Under the hood**

- **Long Claude chats open without holding anything up,** and so does searching their history. A saved index makes later starts quicker.
- **Together waits until each reply has saved its record of changes** before passing the work on. Stopping a held request gives you back its words, pictures and who it was for.
- **Undo leaves shared changes alone** when assistants working at once used commands or other tools and their work can't be told apart, and it keeps a file you edited while it was checking.
- **Held messages come back safely.** A message waiting its turn that gets interrupted is saved above the message box, without touching what you've started writing since, with **Back to newer draft** if you swap it in.
- **Gemini in more places.** Switcher Lite offers Gemini's models and modes and "At once" for a crew, and Gemini's file writes count toward same-file warnings and change tracking. Antigravity installed as a `.cmd` starts cleanly on Windows.
- **Routines:** every few minutes or hours, and a time to stop after. Watchers on a command don't stall other routines or fire again on long output, and a Codex routine due at startup waits for its sign-in check. Slack watchers work on Windows and Linux too, and a repeating queued task keeps its mode and **Not before** time.
- **Codex queues recover** from very quick replies, an interrupted start and reconnects, and new chats and tasks use the Codex account you picked.
- **Chats with a lot of pictures keep less in memory,** and long Codex replies let go of finished tool output sooner, without losing approvals still waiting, requests not yet sent, or safe Undo.
- **Assistants sharing a chat see more of each other's work:** where pictures were saved, and every file in an edit of several. Undo tells same-named files in different folders apart.
- **Long Codex chats no longer show a stretch of messages twice** where the older history meets the live part, and no earlier reply goes missing there.
- **Windows commands:** non-English output stays readable when it arrives in pieces, and a command with endless output can't keep growing.
- **Switcher Lite is easier to read and use.** On every page in every look: nothing under 11 pixels, text that stands out, buttons big enough to hit, and a keyboard focus you can see. Attachments you haven't sent stay with their chat when you switch, and its alerts reach the Android app too.
- **Review loops and races:** a very quick reply no longer hangs a review loop, an error names the right round, a race whose copy has gone doesn't error when its changes are read, and a stopped racer reopens with the right assistant.
- **The read-only guard holds.** A run that should only read could still write: a redirect after a pipe, a `$(command)` inside double quotes, creating or deleting a git branch, `--output` on `git log`. All refused now.
- **Copies, partners and Stop.** A copied chat no longer takes its original's partner. Stop reaches a partner that's still starting or waiting its turn, and cancels what was queued for it. A partner that had to restart finishes before the next one is told.
- **Phones.** Removing a phone ends everything it had open straight away, without touching your other devices. A slow or sleeping phone can't pile up memory on the PC; it reconnects and catches up.
- **Restarts.** A new Claude chat has its id from the start, so one left running can be found again, and an older offer to reopen a chat isn't lost when a restart finds nothing open.
- **Rare, and gone:** a message starting with a broken `<other-chat` tag could freeze the app; a repeating error could flood the log and hide a different one; one enormous record in a chat's file could run the search index out of memory (it's skipped now, and the chat's untouched); a damaged Ollama key gave a baffling error instead of saying what was wrong; a home folder written with a Windows short name (`C:\Users\LONGNA~1`) brought the whole app down the moment a chat was saved.
- **One live connection per window.** A browser keeps six connections open to one address, and a chat with two partners took four, so a second window could leave none and every click waited. Now they share one.
- **Pictures load without holding up anything else,** and "Picture copied" shows above the picture viewer instead of under it.
- **One folder, one project.** A folder written two ways (`C:\x` and `C:/x`, depending on what started the chat) showed as two projects. Two different folders with the same name now say which is which in **New chat**.
- **Cleaning up after a race, in the installed app.** Removing a race's copies could fail and leave them behind in the temp folder. In rare cases, if a copy held a folder link, it could go through the link and delete what it pointed at. Both came from how the app's built-in Node deletes folders on Windows, which plain Node doesn't do, and both are fixed.
- **A project with a built Electron app in it** had its `.asar` files read as folders by the installed app: walked into, and impossible to delete. They're files now.
- **The nightly self-check stops crying wolf.** A longer date ("Saturday, October 31") could wrap to a second line and read as a theme that "looks different". A test failing every night was a new problem every night, because its time was part of its name; now it's one. A new version starts with an empty list of problems: what's been fixed goes, and what hasn't comes back. It's also been run the way the installed app runs it, which is how the cleaning-up bug was found.
- **Fixed:** **Mark done** and **Run the project** answered "Not found": neither had ever reached the PC. Pictures in a document, like `![map](../art/map.png)`, came up broken, and links to a heading did nothing. **Ask Claude to fix this** always failed in the installed app; **Make a copy to share** from the installed app left out how to start it; **Pick another port** for phone access had nowhere to pick one. A new chat reopened right away, before the lists had heard of it, said it wasn't found. A long menu could open over its own **⋯**, so pressing **⋯** again pressed whatever was there; it now opens beside it. **Mark done** showed twice in a chat's menu, and a partner's chat opened twice at once could come up outside the chat it belongs to. A Codex chat's menu now has **Open in a new window** and **Open beside this chat** too.

## Also in 6.6.0: file links that open, chats that come back

- **File links open.** Codex links a file as `/C:/Users/…`, and the app read that as `C:\C:\Users\…`, a place that doesn't exist. Now it opens the file. Paths with spaces in their folders (`C:\Users\me\My Site\plan.md`), folders and zips are links too, in Lite as well.
- **Chats on a 1M model come back.** With `opus[1m]` in Claude's settings, a chat couldn't start again after a restart or an update: the app refused the brackets in the name. Choosing such a model in a chat failed the same way.
- **Long chats stay listed.** A chat whose first message was a big picture or paste, or that opens with a summary of an earlier one, could drop out of the list and not reopen.
- **Move to a terminal moves the chat again.** Since 6.5.6 it asked the chat for a handoff instead (spending a reply) and opened no terminal.
- **With three in a chat, each card acts for the one it came from.** Allow, Undo, Stop and Summarize went to whichever partner was in view: Undo under Gemini's reply could put back Codex's files.
- **Opening a chat doesn't redo what's already happened.** A usage limit from hours ago could switch the chat to another account as you opened it, even mid-reply, and a big change could be reviewed by Codex again.
- **Your pictures and last words stay with their chat** when you look at another. A picture you'd pasted used to be dropped, along with whatever you'd typed in the last moment; and a message sent just as you switched could come back as a draft.
- **Taking turns waits for a real answer.** Sent while the first one was mid-reply, the next one started before the first had read your message. Now the round starts once it's done (and says so). One that fails by itself no longer ends the round for the others; Stop still does.
- **Gemini:** can't get stuck on Working after Stop or a crash; Stop ends a round or a plan; **Ask a side question** works in a Gemini chat. **Codex:** a copy's first message can't go to the original chat; Stop works while a reply is starting.
- **Carry on when it's back** works with the window closed: the chat isn't stopped as idle while it waits.
- **Started with Windows, it does its work.** Hidden at login, it had no page running, so no notifications, tray counts or keeping the PC awake until you first opened it.
- **A chat left running over an update isn't cut off mid-step.** A long command writes nothing while it runs; the app now gives that half an hour, rather than 90 seconds, before it counts as finished. A failed look at what's running no longer reads as "nothing is", which could open a chat twice. The Commander comes back with its tools, and chats waiting to come back stay on offer until you reopen them or say Not now.
- **Find and saving reach everything:** searching opens a folded chapter or a reply's folded steps with a match, and Export and Save as a page include folded chapters. **Show earlier** can't load a page twice, and the chat you clicked last is the one that opens.
- **Lighter:** a reply streaming in only draws what's new, and Lite draws a few times a second rather than on every word. The chat list is sent to each window at most every 10 seconds while chats write (added or removed chats at once), Gemini's list reads only the start of each file, and finished chats are let go of memory.

## Also in 6.6.0: the Commander's tools, no more surprise copies, chats that pick up where they were

- **The Commander works in the desktop app.** Its tools (list, read and nudge your chats, answer them, start sub-sessions, set up routines) never connected there: they were started with the desktop app's own program in the wrong way, which opened a second copy of the app instead, and it closed at once. They connect now.
- **Chats left running by an update or a crash pick up where they were.** If Session Switcher is closed without stopping its chats (an installer run by hand, a crash, Task Manager), they carry on by themselves with no way to reach them, and the app then thought they were open somewhere else: it wouldn't open them, only copy them. Now it finds them, shows them as **finishing from before the restart** (read along live), and once each has finished what it was doing, it stops it and opens that same chat here again.
- **Copies only when you mean it.** **Open a copy** now asks first and says what a copy is: a second chat with the same history, working alongside the first. And a copy is named “(copy)” everywhere, not after its first words, so it can't be mistaken for the chat it came from.

## Earlier in 6.5.6: big Codex chats open again, Lite in the desktop app, a self-check that works, and Continue in a fresh chat

- **A Codex chat full of pictures no longer cuts the app off from Codex.** One chat's history (2.4 GB of portraits) came back as more than the app could read at once, and from then on every Codex chat lost its connection: one wouldn't open, one showed no chats, one sat thinking, until a restart. Now such an answer is set aside and only its own request fails; that chat's history comes a few turns at a time (every step still shown, the rest with **Earlier**). Claude and Gemini chats are guarded the same way.
- **Switcher Lite opens in the desktop app.** Its pages were left out of the installer, so `/lite` only showed an error there. They're in now, with the helper commands its tools use.
- **The nightly self-check works on your PC.** It runs the app's own tests on the installed copy, and it couldn't pass there: some of its tests needed parts that only a developer's copy has, and the theme check counted every update as a failure, every night after. Now those tests skip where they can't run, and the theme check starts fresh with each new version (a real change shows once, then becomes the new look to compare with).
- **Continue in a fresh chat:** in a chat's **⋯** menu. The chat writes a handoff (the goal, what's done, where it stands, the files that matter, what's next), and a new chat in the same folder, linked to the old one, opens with it in the message box to read and send. For a chat that's grown long or slow.
- **Recent, in the sidebar:** your six latest chats (any assistant) under Pinned, with their project and how long ago, and **All recent chats** at the foot.
- **A steadier log:** a message repeated thousands of times is written once a minute with a count, so the part that says what went wrong stays in it. And Claude chats start even if Windows' cleanup emptied the temp folder (it held a note Claude Code needs).

## Earlier in 6.5.4 and 6.5.5: Update Codex and Gemini from Setup, a safety fix for links, and a smoother app

- **Update Codex** and **Update Gemini** in Setup, beside **Update Claude Code**. New Codex models (like GPT-6.1-Sol) only show up with a newer Codex, so Setup's Codex part now says which version you have and when a newer one is out. If Codex or Gemini chats are running, it says so: Windows can't update a program that's in use, so stop them and click again.
- **Safer links:** a link or picture with a network path (`\\some-server\share\…`) no longer opens, and isn't even looked up. Looking one up made Windows connect to that server and offer it your sign-in. Folders on your own computer open as before.
- **Together, steadier:** if one of them can't take your message, it says who missed it and the others carry on (no error asking you to send it all again), and taking turns no longer stalls when one in the middle can't start. From Codex's own check of the app.
- **With three in a chat:** "still working, send now?" and the light along the message box notice every one of them, not only the one in view; `@gemini` and `@all` work like `@codex`; a Gemini chat that stops says Gemini (not Claude Code); a Gemini partner's "getting full" note names Gemini.
- **Smoother:** the buttons under the message box aren't redrawn several times a second while a reply streams (a tooltip under your pointer stays put), and while Session Switcher is minimized or in the tray it waits to redraw until you're back; the title and the tray's count stay up to date.
- **Race on a Mac:** a copy's quick edit that kept a file the same size could go unseen; now it's always counted.

## Earlier in 6.5.3: pick who works together, pictures you can zoom and copy, Gemini in the top bar, links to any folder

- **Pictures open fitted to the window.** A tall screenshot used to open at full size with most of it cut off; now it fits whole. Zoom with the mouse wheel (or pinch on a phone, or − and +), drag to look around, and press 0 to fit it again.
- **Copy picture and Save** in the picture viewer (Ctrl+C, Ctrl+S): copy it and paste it anywhere to share it. Pictures opened as files can be copied and viewed full screen too, and a picture you're about to send opens full size when you click it.
- **Gemini in the top bar:** click the account chip and Gemini has its own row, with your Google AI plan. When a model runs out of quota, it says when it's back (Antigravity can't say how much is left, so there's no percentage).
- **Together: pick who works on your message.** One **Together ▾** button under the message box (in place of All and Plan, which hid each other): tick who takes your next message and in what order (Claude and Codex, Gemini then Codex, all three…), and whether they **take turns**, work **at the same time** (Claude on the code while Codex makes the images: say who does what, and each keeps to its part) or **plan first**. The chat's own assistant can sit out.
- **Links to any folder on your computer open,** not just ones in your user folder: a site in `C:\Sites`, a game on `D:\`. **Work here** starts a Claude, Codex or Gemini chat in that folder, **Open in Explorer** opens it, and a web page has **Open in browser**. Sign-in files, key folders like `.ssh`, AppData and other people's user folders stay closed.
- **Lite, from Ryan:** **Later** is a bucket of its own at the end of the sidebar (folded, one click to open) instead of a line under each project; a project with only one stage shows no stage label; and on a phone the page no longer stays pushed down after the keyboard closes.

## Earlier in 6.5: Switcher Lite, groups, the Commander and routines

Mostly from Ryan.

- **Switcher Lite:** a second, calmer way into the same app at `/lite` (on your phone too): what needs you, plans with a use-next order, buckets for your projects, lighter chats with a side chat, and pages for bugs, routines, images and clean-up.
- **Groups:** gather chats you're juggling in the sidebar and on the hub. Right-click a chat → **Move to group…**, or drag it there.
- **Sub-sessions:** start a linked chat from any chat, with a brief.
- **The Commander:** one chat that can see and nudge the others (and, if you let it, answer their requests).
- **Routines:** chats that start on a schedule, or when a Slack channel or a command has something new. Repeating tasks are routines now.
- **New chats start in Auto (Claude) and Full access (Codex),** unless a chat or project remembers another mode. Change it in Setup.
- **A tidier message box:** icon Send and Stop buttons, and a simpler model picker.
- **Codex:** chats pick up on the model they started on, and a **Fast** setting per chat.

## Also in 6.5

- **Long tasks keep going.** When Claude leaves a build, tests or a helper running in the background, its chat is no longer stopped for being idle (that ended the work, and the reply Claude gives when it's done). The chat and the hub say **Working in the background**, and a restart or update waits for it, or says it would end it.
- **Gemini everywhere:** the Commander reads and nudges Gemini chats, routines can run on Gemini, and side chats, sub-sessions and renaming work for Gemini chats. In Lite, **Who answers** offers each assistant you have, or All.
- **Every partner in view:** reopening a chat with Codex and Gemini both in it shows each one's earlier messages, in order.
- **Lighter on your PC:** the check for chats open in terminals asks one PowerShell that stays running instead of starting a new one every 10 seconds (about 90 times less CPU). Lite's background checks wait until you open Lite, and never hold up the app.
- **Lite on Windows:** Clean up shows real sizes and finds every folder it should; Lite's sign-in and model list work without Unix tools. The Bugs page works for any GitHub repo.
- **Out of usage:** choosing **Carry on when it's back** (or handing it over) now calls off the automatic switch to your other account.
