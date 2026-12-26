# Changelog

All notable changes to AngKorGit are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/) and versions follow
[Semantic Versioning](https://semver.org/).

## [Unreleased]

## [0.30.0] — 2026-12-26

The speed and safety release. Big repositories scroll and refresh much faster, the
built-in editor keeps your line endings and holds on to unsaved text when you look at
something else, and saved tokens and repository files are handled more strictly. If
your self-hosted server only speaks HTTP, it keeps working after the update.

### Added
- **Copy as diff** (#99). Select lines in a diff, right-click and pick Copy as diff
  to copy them with their `+`, `-` and space prefixes, ready to paste into a chat or
  a review comment. In side by side view it copies both sides of the selected rows.

### Changed
- Much faster on big repositories. On a repository with 100,000 commits, 20,000 files
  and 200 branches, scrolling deep into the graph went from about 530 ms a page to
  20 ms, refreshing the branch list from 2.8 s to 0.3 s, and the history of a file that
  rarely changes from 4.4 s to 2.9 s. When reading the status is slow because file
  timestamps changed, AngKorGit now has Git refresh its index in the background, which
  took that status from 1.6 s to 0.15 s.
- A commit message that was wrapped at about 72 columns reads as normal paragraphs in
  the commit panel, instead of breaking again in the middle of a line. Lists, code and
  trailers stay as they are, and editing the message still shows the original.
- The graph shows the exact number of commits instead of "200+".
- The graph no longer shows a second "HEAD" label for the remote's default branch. It
  looked like the place you had checked out.
- Unsaved text in the built-in editor is kept when you open a diff, look at a file's
  history or switch to another repository, and it is there when you come back. It is
  still lost when you quit.

### Fixed
- The built-in editor turned Windows line endings into Unix ones when you saved, so
  every line of the file showed up as changed. It now keeps the ending of each line.
- Saving in the built-in editor no longer overwrites a file that something else changed
  in the meantime. It asks first.
- Stashing or discarding a symbolic link whose target is missing left the link in the
  working copy. Applying one file from a stash also brings a link back as a link.
- Recent versions of the Gemini CLI refused to start from AngKorGit with "not running in
  a trusted directory".
- Two open tabs with the same long folder name drew their parent folder hint over
  the next tab, and the active one lost its close button. The hint now stays inside
  its own tab (#94).
- The Commit button's tooltip says "Write a summary to commit" when the summary is
  the only thing missing, instead of just "Commit" on a disabled button (#92).

### Security
- A symbolic link in a repository can no longer make AngKorGit read or write a file
  outside that repository, for example when resolving a conflict or editing a file.
- Claude Code, OpenCode and Cursor are now started without the tools they do not need
  for writing text (read only for Cursor), so text hidden in a diff cannot talk them
  into running something. Every request also runs in its own private, empty folder.
- The app window has a content security policy, so it only runs its own code.
- Updated `rustls` and `cookie` to versions that fix reported vulnerabilities.
- On Windows, Open in external app went through `cmd /C start`, so a file in a
  repository with `&` or `%` in its name could run commands when you opened it. Files
  now open through the system shell API and never through cmd.
- Saved accounts are only used over HTTPS unless you allow HTTP for that account.
  Fetch, pull and push used to pick the token by host alone, so an `http://` remote got
  it in clear text, and GitLab checks retried over plain HTTP when HTTPS failed, which
  someone on your network could force to read the token.
- If you already use a self-hosted server over HTTP, it keeps working. The first time
  you fetch, pull or push there, AngKorGit turns on Allow http for that account and
  tells you once that the connection is not encrypted. You can turn it off in Settings,
  Authentication.
- New accounts start with Allow http off, and AngKorGit asks before it sends a token
  over HTTP. Accounts on github.com, gitlab.com and bitbucket.org never use HTTP.
- Requests that carry a token or an AI key no longer follow a redirect to another
  host. Only the `Authorization` header was dropped before, so a GitLab token or an
  AI API key went along with the redirect.

## [0.29.0] — 2026-12-06

The clone release. The clone dialog now lists the repositories from the accounts you
already connected, so you can pick one instead of copying a URL. This release also
fixes a graph that could show the wrong repository after switching tabs during a pull,
and stops Pull all from pulling a submodule on its own. Thanks to @ChrisLauinger77, who
built the clone browser and the submodule fix.

### Added
- **Clone from saved accounts** (#47). Browse and search repositories from your
  GitHub, GitLab or Bitbucket Cloud accounts in the clone dialog. AngKorGit
  remembers the selected account for that repository. The most recently active
  repositories come first on GitHub and GitLab, and a search looks through all of
  your repositories, not only the pages loaded so far.

### Fixed
- A pull, push or fetch that finished after you switched to another tab loaded
  the first repository's graph under the second one. Clicking a commit then
  failed with "object not found". The graph now stays with the tab you are on.
- Pull all pulled a submodule as if it were its own repository when both were in
  the same group. The submodule's row now says it was skipped, and pulling its
  parent still moves it to the commit the parent records. Fetch all fetches it as
  before.

## [0.28.0] — 2026-11-15

The hooks release. AngKorGit now runs the hooks Git runs after a checkout, a pull or
a rebase, so a project's `npm install` or rebuild step happens in the app too. It also
fixes a pull with rebase that got stuck on a submodule update, and makes discarding
staged changes safer. Thanks to @ChrisLauinger77, who reported and fixed all three.

### Added
- **Your `post-checkout`, `post-merge` and `post-rewrite` hooks run** (#82).
  AngKorGit already ran the hooks that come before a commit or a push. Now it also
  runs the ones Git runs afterwards, at the same moments and with the same input:
  `post-checkout` after switching branches, cloning, adding a worktree or discarding
  files, `post-merge` after a merge or a pull that brought in commits, and
  `post-rewrite` after amend, reword or rebase. A failing hook never undoes what you
  did, you get a warning with **Show output** instead. A hook that runs for more than
  10 minutes is stopped and reported.
- **Pull without hooks.** The Pull menu offers it when the repository has one of
  these hooks, or keeps its hooks inside the project (like `.husky`), where a pull
  could bring in a new one. **Skip hooks** in the commit box also covers
  `post-rewrite` when you amend, and a rebase you started without hooks stays that
  way when you continue it after a conflict.
- **Pull all runs `post-merge` too** (#69). One repository at a time, only in the
  ones it updated. A failing hook shows on that repository's row and the rest of the
  group still updates. **Pull all without hooks** in the group menu skips them.

### Changed
- **A rebase with nothing to do does nothing**, like `git rebase`. It says "Already
  up to date" instead of re-creating your commits with new dates.
- **Fast-forward merges and pulls set `ORIG_HEAD`**, like `git merge`, so
  `git diff ORIG_HEAD HEAD` shows what a pull brought in.

### Fixed
- **Pull with rebase no longer fails when the upstream moved a submodule** (#89).
  Your commits are replayed and the submodule follows the new commit. A rebase that
  got stuck this way in an older version finishes with Continue rebase.
- **Discarding staged changes only touches the files you picked** (#91). A file name
  with `[`, `]`, `*` or `?` in it could also reset files the name happened to match.
  Discarding either name of a renamed file now brings the original back, and when
  another Git program is busy with the repository, nothing changes.
- **Discarding several files no longer stops at one it can't discard.** The rest are
  still restored, and AngKorGit names the files that failed instead of saying
  everything was discarded. The same goes for Discard all staged changes.
- Starting another operation while a hook is still running now tells you which hook
  is running instead of showing an error, and aborting a rebase during its
  `post-checkout` hook no longer reports a missing file.
- When a hook leaves something running in the background, Cancel in Pull all waits
  for it where it can and says so on the row when it can't be sure it stopped. Hooks
  that already finished no longer get a warning.

## [0.27.0] — 2026-11-09

The review release. Text is easier to read in every theme, diffs are calmer to review,
and you can compare any two commits. It also fixes two bugs that cost people work:
Continue rebase could drop a commit, and AI failed on OpenAI's newer models.

### Added
- **Compare two commits** (#55). Select two commits in the graph and choose Compare
  these commits to see everything that changed between them, with the same file list,
  diff panel and all files view as a single commit. A swap button turns the direction
  around, and it works for commits on different branches too.
- **Copy the path and line from a diff** (#90). Right-click a line in a diff or in file
  history and choose Copy path and line to get `path:line`, or `path:line:column`
  when you clicked on the code itself, ready to paste into Vim, Zed or VS Code.
- **Show only the commits your search matches.** A search still highlights its
  matches in the full graph. The new filter button next to the match counter narrows
  the graph to just those commits, for example every "into staging" merge, with the
  count beside it. It works with the author search and a branch picked in the
  sidebar, and turning it off brings the full graph back on the commit you had
  selected.

### Changed
- **Smoother sideways scrolling in the graph.** Scrolling a wide graph sideways no
  longer repaints every row, so it keeps up with the trackpad. Avatars and merge
  dots whose lane is out of view now stay pinned to the left or right edge of the
  graph column while the lines scroll under them, so every row still shows who made
  the commit.
- **Easier to read, in every theme.** Secondary text such as folder names, hashes,
  dates and hints was too faint to read comfortably, in some themes barely visible.
  All 16 themes now keep body, secondary and faint text clearly readable, with the
  biggest change in Nord, One Dark Pro, Tokyo Night and both Ayu themes. Code
  comments keep each theme's own comment colour, so code looks the same as before.
- **Calmer diffs for code review.** Changed lines get a lighter green or red, so the
  code's own colours show through, and the changed words keep their strong highlight.
  Inline, Split, History and Blame in the diff header now have text labels when
  there is room, and the file name stays whole while the folder part shortens.

### Fixed
- **Continue rebase no longer loses a commit** (#88). When a rebase stopped because
  a file was in the way rather than on a conflict, Continue reported "Rebase complete"
  but had skipped the commit it stopped on, and any later commit that built on it.
  Continue now applies that commit again, the way `git rebase --continue` does, and the
  stop itself names the file and the commit instead of a libgit2 error code.
- **AI works with OpenAI's newer models** (#86). Reasoning models rejected the
  request because it named the answer length `max_tokens` and set a temperature they
  don't accept, so Test connection said the provider was reachable while every request
  failed. AngKorGit now sends what OpenAI expects, adjusts when a provider turns a
  setting down, and gives a model that runs out of room while thinking a second try
  with more of it.
- **Switching between dark and light no longer flickers.** Search boxes, buttons and
  checkboxes used to fade from the old colours for a moment after the rest of the
  window had already changed. Now everything changes in the same frame, and the
  hover fades still work as before.
- **A squeezed tab no longer shows a stray letter.** When two open tabs share a
  folder name, each shows its parent folder after the name. On a full tab strip that
  hint could shrink to its last letter, which looked like a typo next to the
  shortcut. It now keeps a few letters and the ellipsis.

## [0.26.0] — 2026-11-06

The hooks release. Commits and pushes now run your Git hooks the way `git` does, the
commit graph is easier to follow in busy repositories, and AI can write a new message
for a commit you are rewording.

### Added
- **Commits run your Git hooks.** `pre-commit` and `commit-msg` now run when you
  commit or amend, from `.git/hooks` or `core.hooksPath` (Husky and similar setups
  included), the same as `git commit` does, with the commit's author in
  `GIT_AUTHOR_NAME`, `GIT_AUTHOR_EMAIL` and `GIT_AUTHOR_DATE`. A failing hook stops the
  commit and shows its output, a hook that reformats and re-stages files gets its
  changes committed, and a hook that edits the message is respected. **Skip hooks**
  next to Amend commits without them, like `--no-verify`, and appears only in
  repositories that have hooks.
  Running hooks needs Git 2.36 or newer on your PATH; without it the commit still goes
  through and AngKorGit tells you the hooks did not run. (#82)
- **Pushes run your `pre-push` hook.** Every push in the app (toolbar, graph, sidebar,
  tags, force push and the push in the pull request dialog) runs `pre-push` first with
  the same arguments and ref lines `git push` gives it, including the remote's current
  commit for each ref. A failing hook stops the push before anything is sent and shows
  its output, with **Push without hooks** to go ahead anyway; the Push menu has the same
  entry when the repository has a `pre-push` hook. If the server closes an idle HTTPS
  connection while a slow hook runs, the push reconnects without running the hook a
  second time. With Git 2.36 to 2.39 the hook still runs on macOS and Linux. (#82)
- **Write an earlier commit's message with AI.** The commit message editor in the
  inspector has the same sparkle button as the commit box: it sends that commit's
  changes to your AI provider and fills in a new summary and description, following
  your commit style and branch prefix rules. Edit it, then Save message as before;
  the button stops a run that is taking too long.
- **Branch and tag chips in the graph have the sidebar's actions.** Right-click a
  branch chip to rename or delete it, create a branch at it or open it in a new
  worktree, next to the merge, rebase, pull and push entries it already had. Tag chips
  can be checked out, pushed and deleted from the graph too.

### Changed
- **A tidier commit graph.** Branch lines now run like rails, straight across and
  down with rounded corners, instead of diagonal curves that tangled where branches
  crossed. Lanes keep their spacing in busy repositories, so a commit's avatar no
  longer covers the lines next to it, and every branch and tag chip takes the colour
  of its lane. The row band is a flat stripe that ends in a thin lane coloured line
  before the message, and the uncommitted changes banner no longer lets the rows
  scroll through it.
- **The graph column can be resized and scrolls sideways.** Drag the edge of the Graph
  header to make the column wider or narrower (double-click it to reset). When a
  repository has more branches than the column shows, swipe sideways or use Shift and
  the wheel over the graph, or drag the scrollbar under it, to bring the rest into view.

### Fixed
- Closing a tab right after switching to it (⌘W / Ctrl+W) no longer brings the
  closed tab back a moment later.
- A tab with a short name and a keyboard shortcut no longer shrinks to a sliver of
  its first letter when many tabs are open. Every tab keeps at least a few letters of
  its name, and the shortcut stays visible.

## [0.25.0] — 2026-10-28

The know-before-you-pull release. Pull now tells you ahead of time when it would
conflict or stop at your uncommitted edits, submodules move with the commit the
repository records instead of showing up as a stray change, and scripts without an
extension are highlighted from their shebang.

### Added
- **Scripts without an extension get syntax highlighting from their shebang.** A file
  named `deploy` or `migrate` whose first line is `#!/usr/bin/env bash`, `python3`,
  `node`, `deno`, `bun`, `ruby`, `php`, `swift` or `ts-node` is highlighted as that
  language in diffs and blame. The name and extension still win when they say
  something. (#81)
- **Pull tells you before it goes wrong.** After a fetch, AngKorGit tries the
  pull in memory. When it would conflict, the Pull button carries a warning, its
  tooltip names the files, and clicking it says what will happen before anything
  moves. When uncommitted edits would stop the pull, it names those files and
  offers to stash just them. It follows `pull.rebase`, so a rebase that would stop
  on one of your commits is caught too.

### Changed
- **Submodules follow the commit your repository records.** A pull, checkout,
  merge, rebase, cherry-pick, revert, hard reset or stash pop that moves a
  submodule's recorded commit now checks the submodule out at the new commit,
  fetching it first when it is missing, and the group Pull all does the same. A
  submodule you had moved to another commit yourself, or one with edited files, is
  left alone. Before, the submodule stayed on the old commit and showed up as an
  uncommitted change, and committing everything would have undone the update.

### Fixed
- A submodule checked out at a different commit than the repository records (after
  a pull in the terminal, say) gets an **Update submodule** button on its row and in
  its menu, and its tooltip names both commits. Discard on that row checks out the
  recorded commit instead of failing with "Submodule changes must be discarded
  inside the submodule repository".
- **A repository tab stopped updating when files changed.** Switching tabs while
  the previous repository was still setting up its file watcher (slow for a repo
  with a large `node_modules`) could leave the new tab watching the old folder, or
  watching nothing, until it was reopened.

## [0.24.0] — 2026-10-16

The tab strip release. A repository group fetches or pulls every repository in it
with one click, the tabs share a small window the way a browser's do, on macOS they
sit in the title bar, and the release notes now live inside the app. Fetch all and
Pull all are ChrisLauinger77's work.

### Added
- **Fetch all and Pull all for a group.** Right-click a group header on the start
  page to fetch every remote of every repository in the group, or to fast-forward
  each checked-out branch from its upstream. A live summary lists moved refs with
  their commit counts, repositories that were already up to date, skips with the
  reason (detached HEAD, diverged history, an unfinished operation, local changes
  that conflict with the checkout) and failures, and a partial fetch keeps its
  successes and errors together. Pull never merges or rebases and preserves
  unrelated local changes, exactly like the toolbar Pull. Cancel stops the remaining
  repositories, keeps what already finished and releases the app even while a
  network read is stalled. Per-remote prune settings override `fetch.prune`.
  Contributed by ChrisLauinger77. (#69)
- **What's new inside the app.** A bell in the status bar and a "What's new" link
  in the welcome footer open the release notes for every version, with the one you
  are running marked and issue numbers linking to GitHub. The bell carries a dot
  until you have read the notes for the version you are on.

### Changed
- The tab strip shares a narrow window the way a browser does: tabs shrink to fit,
  long names truncate, the close button stays only on the active tab, and the strip
  only scrolls once every tab has reached its minimum width. A wide window looks
  exactly as before.
- On macOS the tabs sit in the title bar next to the traffic lights, like a browser,
  instead of under an empty title row. Drag the window by the tab strip and
  double-click it to zoom. Windows and Linux keep their native title bar.

### Fixed
- Creating a pull request from a fork into the upstream repository with a
  fine-grained GitHub token now says why GitHub refused it: such a token can only
  act on repositories of the account it was created for, so it needs a classic token
  with the repo scope. The same refusal on your own repository points at the missing
  pull request permission. (#77)

## [0.23.0] — 2026-10-13

The working-copy release. Folders in the file tree stage and unstage as one, the
diff marks the change you are standing on, Settings has a filter box, and a refused
push tells you what the server said. The settings filter is noyobo's work, the
multi-file staging fix is chrismo80's, the empty-commit guard is Bunthoeun Tok's.

### Added
- **Filter settings by title or keyword.** The search field focuses when Settings
  opens, hides non-matching cards and sections, and accepts multiple terms. Enter
  lands on the first match with a locate flash. Escape clears the filter before
  closing; closing resets it, and opening a specific section still works. (#33)
- **Stage or unstage a whole folder.** In the working copy's folder tree every folder
  row carries the same checkbox its files have: unticked under Changes (tick to stage
  everything inside, recursively), ticked under Staged (untick to unstage it all), and
  half-filled in All files when a folder holds both. The chevron and the name still
  fold the folder. (#65)
- **The current change is marked.** Stepping with N / P, → or the header chevrons
  draws a gold bar along the left edge of the change you landed on and the header counts
  "2 of 7 changes", so you can tell which change is the active one in a long diff. The
  file history diff gets the same marker. (#75)
- **View options stays open.** Toggling Word diff, Ignore whitespace, Wrap or Show
  whole file no longer closes the menu, so several options can be changed in one go;
  Escape or a click outside closes it. (#67)
- **Push refusals quote the server.** When a remote refuses a ref (a protected branch,
  a pre-receive hook) the failure toast now carries what the server printed, such as
  GitHub's "Changes must be made through a pull request", under the one-line reason.
  (#76)

### Fixed
- Staging or unstaging a multi-file selection no longer fails with "the index is
  locked": the selection goes to the engine as one call with a single index write
  instead of one call per file racing for the lock (#66)
- **⌘⏎ no longer makes an empty commit.** With nothing staged the Commit button was
  disabled, but the shortcut still committed; it now asks you to stage first, and the
  engine refuses a commit that changes nothing (a merge still commits). A file filter
  that hides the staged files no longer disables Commit or drops its file count.

## [0.22.0] — 2026-10-08

The remotes release. Repositories with more than one remote get a "Pull from" and a
"Push to" list on the toolbar, and the plain buttons now follow the branch's upstream
instead of the first remote in the list. The welcome page can scan a whole folder of
projects into recents, a commit's files can be read on one scrolling page, ⌘P jumps
between repositories, and side-by-side diffs pair changed lines with the line that
really replaced them, with the minimap following suit. The scan, the tab names, the
all-files page and ⌘P are a contributor's work, as are the terminal focus, the empty
panes and the op-ssh-sign fix.

### Added
- **Scan a folder for repositories.** The folder-search button in the Recent
  repositories header (and Scan in the empty state) picks a folder, walks every folder
  under it for Git repositories, including submodules and repositories nested inside
  others, skipping hidden and dependency folders such as node_modules, and lists what it
  found with checkboxes. Repositories already in
  recents are marked, and Add puts the picked ones into the list without opening them. (#60)
- **Same-named tabs tell you which is which.** When two open repositories share a
  folder name, such as a fork and the original or two clones, each tab adds the
  nearest parent folder that sets it apart (“payments · shared-services”). (#60)
- **Every file of a commit on one page.** The diff header of a commit file gains a
  File / All files switch. All files stacks every changed file in one scrolling page,
  GitLab-style: a sticky header per file with its status, folder and line counts, a
  collapse arrow, Collapse all, and a button back to the single-file view. Inline or
  side by side and the view options apply to every file at once. Diffs load as they
  scroll into view, files over 1,500 changed lines start collapsed, clicking a file in
  the commit's file list scrolls to it, scrolling moves the file list's highlight, and
  [ / ] step between files. The choice is remembered. (#60)
- **Pull from and push to any remote.** With more than one remote, the Pull and Push
  menus list every remote under "Pull from" / "Push to", with the default ticked (#61).
  The default follows the current branch's upstream, then `origin`, instead of whatever
  remote happened to be listed first. Pulling from another remote merges or rebases
  onto that remote's branch of the same name, like `git pull <remote> <branch>`, and
  pushing to another remote leaves the branch's upstream alone. The command palette
  carries the same entries.
- **⌘P switches repositories.** A search box over every recent repository, matching
  name or path, with the current repository and open tabs marked. Enter switches to the
  repository's tab when it is already open and opens a new tab otherwise; it works from
  the welcome page too. ⌘K stays the command palette (⌘P used to open it as well). (#60)
- **⌘T opens a repository in a new tab**, the same as the + button at the end of the
  tab strip. (#60)

### Fixed
- Side-by-side diffs pair each changed line with the line that actually replaced it
  (#62). A line inserted between two edited lines used to steal the next deletion,
  so the word marks described the wrong edit and the real replacement sat alone on
  the row below. Lines are now paired by how many words they share; an unrelated
  insertion gets its own row, and a single replaced line always shares one. The diff
  minimap reads the same pairs, so its marks line up with the rows (#63).
- Opening the terminal now focuses its input immediately, so typing works without
  clicking inside it first. (#56)
- Commit signing through 1Password's op-ssh-sign never found the signature: the
  buffer handed to the signer carried a `.buf` extension, and op-ssh-sign writes its
  `.sig` with the extension replaced rather than appended. The buffer has no extension
  now, so ssh-keygen and op-ssh-sign land on the same file. (#59)
- A tab whose folder was moved or deleted no longer lingers next to the repository's
  new location. The tab strip checks its folders and closes the ones that are gone,
  with a note naming them. (#60)
- Clicking into a file diff and pressing ← closes it again, and → steps to the next
  change. The window-level arrow shortcuts never fired: the shortcut hook marked the
  key event as handled before the diff panel checked it, so only the file list's own
  keys worked.
- A commit clicked while a search was still running stays selected. The first search
  in a repository can take a moment, and when its result arrived it jumped to the
  first match even though you had already picked another commit. A late result now
  keeps your selection, and clicking a matching commit moves the "n of m" counter to
  it so Enter continues from there.

### Changed
- **Empty panes use one panel.** Diff blanks, a file with no history, an empty graph, a commit with no files, a welcome search with no matches, and an empty rebase plan use a centered panel (icon, title, one line) instead of a faint sentence. A staged whitespace-only file says those changes are still staged. (#50)
- Recent repositories keep up to 1,000 entries instead of 30, so a scanned folder of
  projects is not cut short. (#60)

## [0.21.1] — 2026-10-04

A patch for the horizontal scrollbar that 0.21.0 introduced. On macOS it halved every
trackpad pan and drew no thumb to grab, and dragging a text selection past the edge of
the code did not pan the lines. All three are fixed; nothing else changes.

### Fixed
- Horizontal scrolling in a diff with long lines felt heavy and jittery since 0.21.0: the
  new scrollbar echoed every position back into the pan, so a trackpad gesture moved the
  code forward one frame and back the next and only about half of it landed. The pan now
  ignores its own scrollbar echo, so the code follows the gesture pixel for pixel again.
- The horizontal scrollbar under a long-line diff had no visible thumb on macOS, so there
  was nothing to grab with a mouse. The bar now draws its own thumb: drag it, click the
  track to page, or scroll over it, and it stays visible instead of fading out.
- Selecting text in a long-line diff and dragging past the right edge of the code now pans
  the lines along with the pointer and keeps extending the selection, the way an editor
  does. Before, the drag stopped at the edge and nothing moved.

## [0.21.0] — 2026-10-04

The groups release. Repositories can be sorted into named groups, on the welcome page and
in the tab strip, where each group gets a colour, a name and a collapse toggle so a dozen
open tabs fold into three or four labels. ⌘W closes a tab. Long diff lines get a real
horizontal scrollbar from a contributor, the commit box stops capitalising conventional
prefixes, images other than PNG paint again in the diff, and the pull request dialog can
push an unpushed branch itself.

### Added
- **Repository groups.** Repositories on the welcome page can be sorted into named
  groups, such as Frontend, Backend, Work or Personal. Right-click a recent repository
  or a tab and choose Add to group, or drag a repository onto a group. Each group is a
  collapsible section with its own colour and a count, repositories outside any group
  stay under Other, and nothing changes until the first group is created. A group's menu
  opens every repository in it as tabs in one go, closes those tabs again, renames or
  recolours it, or ungroups it without touching the repositories. The repository menu in
  the toolbar lists repositories under their group, the palette offers Open all in and
  Close all in for each group and finds repositories by group name, tab tooltips name the
  group, and a worktree follows its main repository's group.
- **Tab groups in the tab strip.** Open tabs cluster by group, each group marked by a
  thin edge in its colour above the tabs and its name in small coloured type at the
  front, while repositories outside any group stay plain. Click the name to collapse the
  group to its name and a count, so a dozen open repositories fold into three or four
  labels; the active tab always stays visible. Drag a tab into another group or onto its name to move the repository into
  that group, or next to an ungrouped tab to take it out. Right-click the name to collapse or
  expand the group, collapse every other group, open the rest of its repositories,
  close its tabs, edit it or ungroup it. ⌘1 to ⌘9 and ⌘⇧[ / ⌘⇧] follow the order on screen. Groups
  keep the order you give them: drag a group's name onto another group in the strip, or drag a
  group header on the welcome page (its menu has Move up and Move down too), and every
  list follows.
- **⌘W closes the current tab** (Ctrl+W on Windows and Linux), the way browsers and
  GitKraken do. Closing the last tab returns to the welcome page. Inside the terminal the
  keys still reach the shell.
- **A tab strip that stays readable.** Thin separators sit between neighbouring tabs and
  step aside next to the active one, and once tabs overflow the window a list button appears at the end of the strip with
  every open tab by group, so a tab that scrolled out of view is one click away.

### Fixed
- Long diff lines can be reached with a horizontal scrollbar or Shift+mouse-wheel in
  inline and side-by-side views, including changes opened from a selected commit. The
  scrollbar stays visible while scrolling vertically.
- Typing a conventional prefix such as `fix:` in the commit summary no longer comes back
  as `Fix:` from the field's automatic capitalisation. Spell check stays on.
- JPEG, GIF, WebP, BMP, ICO and AVIF images in a diff painted blank, because every
  non-SVG image was sent to the webview as `image/png`. Each extension now gets its own
  media type. (#51)
- The pull request dialog could be filled out on a branch that was never pushed, only to
  find Create disabled at the end. The note now carries a Push button that pushes the
  branch with its upstream and enables Create, keeping the title and description. (#54)

## [0.20.0] — 2026-09-30

The keyboard release. → walks through the changes of an open diff, ⌘1 to ⌘9 and
⌘⇧[ / ⌘⇧] switch repository tabs, and any repository can be given its own key
combination that jumps to it from anywhere in the app, shown on the tab, the welcome
page, the repository menu and the palette. The diff learns to ignore whitespace from a
contributor, a pushed commit's message can be edited after a warning, force push from
the menu asks first, and Cursor CLI works on Windows.

### Added
- **Ignore whitespace in the diff.** View options gains an Ignore whitespace checkbox
  (`git diff -w`). It applies to the working copy, commits, and file history. Hunk and
  line staging turn off while it is on, because the hunks on screen are not the patch
  git would apply, and a file whose only change is whitespace says so instead of showing
  an empty diff. (#38)
- **→ walks through the changes.** With a diff open, → jumps to the next change, the
  same jump as N, wrapping around inside the file. ↑ and ↓ still switch files and ←
  still returns to the graph, so a commit can be read from the arrow keys alone.
- **Switch repositories from the keyboard.** ⌘1 to ⌘9 (Ctrl on Windows and Linux) jump
  to the nth tab and ⌘⇧[ / ⌘⇧] step through the tabs. Each repository can also get its
  own key combination: right-click a tab or a recent repository and choose Keyboard
  shortcut…, press the keys, and it switches to that repository from anywhere in the
  app, opening it first when it is not open. Combinations need ⌃, ⌥ or ⌘ and cannot
  collide with the app's own shortcuts. Tabs, the welcome page, the repository menu
  and the palette show the assigned keys, and Settings → Shortcuts lists and removes
  them.
- **Tab menu.** Right-click a repository tab for Keyboard shortcut…, Copy path, Close
  tab and Close other tabs.
- **Edit the message of a pushed commit.** Edit commit message is no longer disabled once a
  commit is on a remote. Saving asks first, because the branch then needs a force push and
  anyone who pulled it has to reset.

### Changed
- The commit message editor's summary field wraps long first lines instead of scrolling
  them off to the side, so the start of a long summary can be reached with the mouse.
- Force push from the Push menu asks for confirmation first and names what the remote
  branch will be replaced with. The push-rejected dialog already explained itself and is
  unchanged.

### Fixed
- **Cursor CLI on Windows failed every AI request with "batch file arguments are
  invalid".** Cursor installs a `cursor-agent.cmd` launcher there, and Rust refuses to hand
  a multi-line prompt to a batch file. The app now runs the launcher's own `node.exe
  index.js` entry directly, the way the launcher itself does. (#43)

## [0.19.0] — 2026-09-28

The languages release. The diff highlighter learns Less, SCSS, Dockerfiles, Makefiles,
CMake and the ini family from a contributor, then Astro, Svelte, Vue and HTML: frontmatter
and `<script>` / `<style>` blocks colour in their own language, in diffs and in blame.
Around it, Cursor CLI joins the AI assistants, file history answers N and P like the diff
view, Alt+Up reaches coding agents in the embedded terminal on Linux and Windows, and
reconnecting an account no longer looks like adding one.

### Added
- **Cursor CLI as an AI assistant.** Settings → AI → Installed AI CLI detects Cursor's
  `agent` (and the older `cursor-agent` name) next to the other CLIs and runs it in print
  mode with your own Cursor login, trusting only the empty scratch folder it runs in. A model override passes through as `--model`. (#43)
- **N and P in file history.** The diff pane of file history jumps to the next and
  previous change with the same keys as the diff view, and its header carries the same
  arrows and change count. (#44)
- **More languages in the diff highlighter.** Diffs for Less, SCSS, Dockerfiles,
  Makefiles, CMake, `.ini` / `.properties`, and `.editorconfig` pick up highlight.js
  grammars instead of rendering as plain text. Common aliases (`cts`, `pyi`, `mdx`,
  `kts`, …) and basenames (`Dockerfile`, `Makefile`, `CMakeLists.txt`) map to the
  right grammar. CSS selector token classes are coloured so style diffs are readable.
- **Astro, Svelte, Vue and HTML blocks in the diff highlighter.** `.astro` files colour their
  template as markup and the `---` frontmatter as TypeScript, and `<script>` and `<style>`
  blocks in Astro, Svelte, Vue and HTML files colour as TypeScript or JavaScript (following
  `lang="ts"`) and CSS, SCSS or Less, in diffs and in blame. `.svelte` uses the markup grammar
  and `.toml` the ini grammar, so no new grammar ships for any of it.

### Fixed
- **Alt+Up and Alt+Down reach the shell in the embedded terminal on Linux and Windows.**
  xterm.js rewrote them into Ctrl+Up and Ctrl+Down there, so a coding agent's "Alt+Up to
  answer" shortcut never fired. The terminal now sends the Alt sequence itself on every
  platform. (#45)
- **Reconnecting an account no longer looks like adding one.** "Reconnect with a new
  token…" now opens the form titled with the account, locks provider, host and username,
  and its button reads Reconnect, so a typo cannot create a second account.

## [0.18.0] — 2026-09-24

The review release. AI can now review one file from its diff or a whole commit from the
inspector, with findings by severity, a verdict and quoted lines that jump to the code; the
answers no longer stop mid-sentence. Around it, a pass over the working copy and the commit
file list, push failures that explain themselves, self-hosted forges on custom domains, and
an embedded terminal that finally sees your login-shell PATH.

### Added
- **AI review and explanation for one file.** The diff header has a sparkle button with
  two actions, Explain changes and Review changes, for the file on screen: a working copy
  change (staged or unstaged) or a file inside a commit. The answer opens in a strip under
  the diff header, so the code keeps its full width; fold it to one line with the verdict, or
  open it in a full view. Every line the AI quotes is a link: click it and the diff scrolls
  to that line and highlights it. The strip can be stopped while it runs and is dismissed
  when you leave the file. The AI is told where the file sits and which other files changed with it, so code
  that moved to another file is not reported as missing. Reviews follow the same conventions
  as the staged review, including `.angkorgit/review.md`.

- **Review a whole commit with AI.** Commit details has Review with AI next to Explain
  with AI. The review covers the commit's full diff, knows the commit message and its file
  list, follows the same conventions as the other reviews, and lands in the same card with
  findings by severity and a verdict. Explain with AI gets the same context.

### Changed
- **Diff header fits narrow windows.** Word diff, line wrapping and whole-file view moved
  into one View options menu, the change and file counters no longer wrap onto a second
  line, and below about 960 px the header drops its labels and keeps the icons.
- **Sidebar headers keep their names.** Section actions only take room while you hover or
  focus the header, so a narrow sidebar no longer shortens "Worktrees" to "W…".
- **A calmer working copy.** File rows carry a small square change mark (M, A, D, R) instead of
  a round pill, in the working copy and in a commit's file list alike. The full-path tooltip
  opens under its row rather than over the graph. A divider separates Staged from Changes,
  an empty Staged section shows a small card saying how to fill it, Review is disabled with
  the same reason as Commit, and the Commit button shows its shortcut on hover.
- **A clean working tree is one card.** Instead of two empty sections and a stray Amend
  link, a clean repository shows a single "Working tree clean" card with Amend last commit
  inside it.
- **File rows show the folder that matters.** In the working copy and a commit's file list the
  dimmed directory now truncates from the front, so a long path ends with its nearest folder
  instead of a shared prefix. The open-diff chevron in a commit's file list appears only on
  the hovered or open row.
- **Working copy file menu.** Discard changes sits next to Delete file at the end of the
  menu, under one separator, so the two destructive actions are together.
- **Smaller things.** The uncommitted row wears a plain WIP chip instead of `// WIP`; the
  welcome page's search box says "Search repositories" and shows its keyboard hints beside
  it instead of inside a cut-off placeholder; file history shows a proper empty state when
  a commit did not touch the file; the pull request dialog's notes are hint rows with an
  icon and a tone, and a trunk branch such as main no longer pre-fills the title; the
  command palette shows ↑↓ ⏎ esc hints in a footer and ⌘R on Refresh; the lane colour band
  behind the graph is visible on light themes.
- **AI answers are written for reviewers.** Explanations come as What it does, Changes and
  Worth checking; reviews as Summary, Findings (Bug, Risk or Nit, quoting the exact line,
  what is wrong, how to fix it) and a Verdict. Both apply to the staged review and the commit
  explanation too. The answers render as real sections with Bug, Risk and Nit badges and a
  coloured verdict, in the strip, the staged review card and the full-view dialog alike.

### Fixed
- **Push no longer reports success when the server refused a ref.** libgit2 returns Ok even
  when the server rejects one ref, so a tag that already existed elsewhere still toasted
  "Pushed". The engine now collects the per-ref status and fails with the rejected refs
  named, git style. (#41)
- **A non-fast-forward push explains itself.** Instead of the raw libgit2 text, Push now
  opens a small dialog offering Pull with rebase (someone else pushed) or Force push (you
  rewrote pushed commits), each with a one-line explanation. Other callers get a plain
  sentence with the same two options. (#40)
- **Side-by-side blank bands no longer catch the caret.** The empty side of a paired row now
  carries an invisible anchor, so dragging a selection through it keeps going downward
  instead of jumping back up. Copy is unaffected. (#42)
- **Self-hosted forges on custom domains.** A remote host the substring rules do not
  recognise takes its forge kind from the account connected for that host, so a GitLab on
  code.example.com gets its merge request button, links and account. Hosts nothing knows
  show a "Connect code.example.com" hint in the status bar instead of nothing. (#32)
- **The embedded terminal gets the login-shell PATH and a UTF-8 locale.** The first
  terminal probes `$SHELL -ilc env` once (5 s cap) and applies that environment to every
  session, so Homebrew and friends resolve; LANG keeps an existing UTF-8 value and upgrades
  anything else (zh_CN to zh_CN.UTF-8, C to en_US.UTF-8), so CJK typed at the prompt echoes
  correctly. (#37)
- **AI answers stopped mid-sentence.** Every provider was capped at 1024 output tokens, and
  models that reason before answering (Gemini 2.5 among them) spent most of that budget
  before writing. Explanations, reviews, PR descriptions and summaries now get a 4096-token
  budget; commit messages keep the short one.

## [0.17.0] — 2026-09-22

The whole-tree release. The inspector can show every file at a commit, not only the
changed ones, a commit's file list filters by kind of change, the sidebar sections wear
the same gold tiles and count badges as the rest of the app, Push with tags works again,
and a dead remote no longer stops the others from being fetched.

### Added
- **All files view.** The Inspector's list and tree toggle has a third mode, All files,
  which shows every file at the selected commit (or in the working copy) as a folder tree
  with the changed ones marked. Folders without changes start collapsed, unchanged files
  open read-only in the centre with an "unchanged" badge, and changed files keep their
  diff, checkbox and menus.
- **Filter a commit's files by kind of change.** The M, A, D and R counts in a commit's
  Files header are buttons now. Click one to see only those files, and All brings the rest
  back.

### Changed
- **Sidebar sections are easier to tell apart.** Each section header (Branches, Worktrees,
  Merge requests, Remotes, Tags, Stashes, Submodules) now carries its icon in a small gold
  tile and its count in a badge, the same devices the rest of the app uses, so two open
  lists no longer run into each other and nothing needed a divider.

### Fixed
- **Selecting past the bottom of a diff.** Dragging a selection below the visible area used
  to fall apart once the view scrolled: copy returned one line and the highlight moved
  when you scrolled back. The selection now grows to the last visible line while you hold
  the mouse below the diff, and copy returns every selected line.
- **Push with tags failed** with `not a valid reference 'refs/tags/*'`. libgit2 does not
  expand the glob git uses, so the engine now names each local tag in its own refspec. (#34)
- **Fetch keeps checking every remote.** A failing remote no longer prevents the others
  from being fetched on later automatic runs. Partial results name the failed remotes,
  and the status bar keeps showing when a successful fetch or pull last happened.

## [0.16.0] — 2026-09-20

The quiet release. macOS stops asking for folder access every time you come back to
the window, a commit message you have not pushed yet can be fixed in place, and the
interface, the diffs and the terminal can use the fonts you already have. GitHub
Copilot CLI joins the installed AI providers, the GitHub account form finally
mentions fine-grained tokens, and "Show in file manager" on Windows opens the right
folder again. Christian Lauinger shaped this version with the Copilot provider and
the Windows report.

### Added
- **Choose your fonts.** Settings → Appearance has a Fonts card with three pickers over
  the fonts installed on your computer, each name shown in its own face: Interface for the
  whole app, Code for diffs, hashes and commit details, and Terminal, which follows Code
  unless you give it its own font and size. The preview line shows the terminal result,
  everything switches right away, the choice is remembered, and Reset fonts brings the
  defaults back. A font removed since you picked it says so instead of failing quietly,
  and the card links to Nerd Fonts for glyphs. (#28)
- **Fine-grained GitHub tokens, explained.** The GitHub account form keeps its classic
  token link and now adds the fine-grained token page next to it, with the two permissions
  it needs spelled out (Contents and Pull requests, read and write). Both kinds have
  always worked; the form just never mentioned fine-grained tokens, which left
  organizations that require them guessing. (#31)
- **Edit a commit message in place.** Select a commit you have not pushed yet and
  double-click its message in the inspector, or use the pencil button or the graph's
  right-click menu. The summary and description open as the same two fields as the
  commit box, the description opens at the height of the message and can be dragged taller,
  ⌘⏎ saves and Esc cancels. The latest commit is amended without touching
  your staged or unstaged changes; an older commit is rewritten together with the
  commits above it, which needs a clean working tree. Commits already on a remote keep
  the button disabled, and the change is undoable. Suggested by users who kept fixing
  typos with a manual amend.
- **GitHub Copilot CLI as an installed AI provider.** AngKorGit detects the
  `copilot` binary, including WinGet installs on Windows, and runs prompts through
  the user's existing Copilot login and quota with optional model overrides.

### Fixed
- **macOS stops asking for Desktop, Documents and Downloads access again and
  again.** The app bundle shipped without a code signature, so macOS could not hold
  on to the permission you granted and asked again the next time the app touched a
  repository in one of those folders, often several times in a row and every time
  you came back to the window. The bundle is now signed as a whole. macOS asks once
  per installed version and remembers the answer.
- **"Show in file manager" on Windows opens the file's folder again.** Explorer was
  handed a path with forward slashes, quoted as a whole together with its `/select`
  switch, and fell back to a default folder. Reported by Christian Lauinger. (#26)

## [0.15.0] — 2026-09-16

The upstream release. Add a remote from the sidebar, file a pull request from a
fork into its upstream, and clone into the folder you always use. SSH remotes on
Windows now accept the ed25519 and ECDSA host keys servers actually present, a
minified diff no longer freezes on macOS, and a text selection stays on its lines
while you scroll. Three contributors shaped this
version, two of them with their first pull requests to the project.

### Added
- **Add a remote from the sidebar.** The Remotes section header has a "+" and the
  empty state an "Add remote" button. Name it, paste the URL, and it is fetched right
  away so its branches appear. Remove was already there; add never made it in. (#26)
- **Pull requests from a fork into upstream.** When a repository has two remotes on
  the same host that point at different repositories, the create dialog gains an
  "Into repository" choice, pre-set to `upstream` when there is one. The target
  branch list, default branch and reviewers follow the chosen repository, and the
  request is filed there with the fork as its source on GitHub, GitLab and Bitbucket
  Cloud. (#26)
- **Default clone folder.** The clone dialog starts from the last folder you cloned
  into, and Settings → Git → Clone destination lets you pick or clear it. (#26)
- **Right-click menu in the terminal.** Copy, Paste, Select all and Clear terminal. (#26)

### Fixed
- **Fetch, pull and push over SSH on Windows.** The bundled libssh2 was built
  with the WinCNG crypto backend, which cannot negotiate `ssh-ed25519` or ECDSA
  host keys, so talking to servers like GitLab failed with "failed to set
  hostkey preference: The requested method(s) are not currently supported"
  before authentication was even attempted. The Windows build now compiles
  libssh2 against the vendored OpenSSL instead, which speaks every host-key
  type the git CLI does. Local Windows builds of the engine now need Perl on
  `PATH` (e.g. Strawberry Perl) for the OpenSSL compile; release CI already
  provides it.
- **A text selection in a diff stays on the lines you selected while you scroll.**
  Rows that leave the screen are unmounted by the virtualized diff, and the browser
  used to move the selection boundary to whatever row took that slot, so after a
  scroll the highlight sat on different lines. The selection is now tracked by line
  and column and put back on the right text after every scroll, and ⌘C copies the
  full selection even while the selected rows are off screen. Line numbers, change
  markers and hunk headers are no longer selectable, so a drag that crosses them
  keeps to the code.
- **Diffs with very long lines no longer freeze the scroll on macOS.** A minified
  bundle with lines of 50,000 to 300,000 characters used to stall the diff for up
  to a second per frame on WebKit while Chromium stayed smooth. Rows now render at
  most 5,000 characters, with a "… n more characters" tag on the clipped ones, and
  clipped rows skip syntax highlighting. On a synthetic copy of the reported file the
  worst frame went from 1.05 s to 51 ms and the diff opens in a third of the time.
  Copy still uses the full line text. (#27)
- **Horizontal scrolling in a diff stays responsive under load.** The pan of the two
  text layers is composited now instead of repainting every frame, and its scroll
  limit is measured once per gesture instead of on every wheel event, so a busy
  session no longer makes sideways scrolling lag while vertical scrolling feels fine.
- **A shorter titlebar on Linux under Wayland.** The windowing layer that Tauri
  pins puts its own full-height GTK header bar on the window, so GNOME users had
  an empty bar above the toolbar. It is now compacted to the size of its buttons.
  X11 and other desktops are unchanged. Thanks to Christian Lauinger. (#25)

### Changed
- Diff text renders without font ligatures. WebKit shapes ligature fonts on a slower
  path, which cost a factor of 3.5 on long minified rows, and a ligature can hide a
  one-character difference between two lines. Fewer rows are rendered off screen
  while scrolling (overscan 24 → 8), which shortens each scroll burst.

## [0.14.0] — 2026-09-13

The fork workflow release. Fast-forward from the branch menu, every remote fetched
on each tab switch, the repository page one click away, and the AI provider in the
status bar. Two testers filed six issues in two days and every one of them shaped
this version, including a blame crash on uncommitted edits and hunk staging that
only worked on the first hunk.

### Added
- **Fast-forward from the branch menu.** Right-clicking a branch in the sidebar or a
  branch chip in the graph now offers "Fast-forward current to this" next to "Merge
  into current". It is enabled only when the current branch is strictly behind, so
  syncing a fork's `main` with `upstream/main` is one click and leaves no merge
  commit. "Merge into current" keeps recording a merge commit. (#20)
- **AI provider in the status bar.** A chip next to the zoom control names the AI
  provider in use, Gemini, Claude Code, Ollama and so on, with its icon green when
  the last Test connection passed, red when it failed and plain when it has not been
  tested since the settings changed. Nothing is polled; only Test connection writes
  the result. With no provider set up it reads "Set up AI", and clicking it opens
  the AI settings either way. (#23)
- **Open the repository in the browser.** Right-click a remote in the sidebar for
  "Open in browser", or run "Open repository in browser" from the palette, and the
  repository page on GitHub, GitLab, Bitbucket or a self-hosted forge opens in your
  browser. Each remote opens its own page, so a fork's `origin` and `upstream` are
  both one click away. Bitbucket Server paths map to their browse page; a remote
  with a local path has nothing to open and the entry stays disabled. (#24)
- **Avatars from your connected account.** When Gravatar has nothing for an author,
  the graph, commit view, file history and blame ask the repository's forge instead:
  GitHub and Bitbucket by the commit, GitLab (self-hosted included) by the author
  email. Needs a connected account for that host and the Pull requests setting on;
  one request per author, cached for the session.

### Changed
- **Fetch reaches every remote.** Auto fetch, the toolbar Fetch and the palette's
  fetch now walk all remotes instead of the first one, so a fork sees `upstream`
  move without a manual fetch. (#18)
- **Zed and Flatpak editors are detected on Linux.** Zed's `zeditor` package name
  and the Flatpak exports of Zed, VS Code, Sublime Text, GNOME Builder and Kate are
  recognised by the External editor picker. (#18)
- **Editors are found in their default install folders.** On Windows the External
  editor picker looks in the usual install locations of VS Code, Cursor, Windsurf,
  Sublime Text and the JetBrains Toolbox scripts even when their launcher is not
  on PATH; macOS and Linux add the JetBrains Toolbox scripts folder.

### Fixed
- **Blame no longer crashes on a file with uncommitted changes.** Blaming the working
  copy of a tracked file you had edited aborted the whole app: libgit2 splits a
  committed block around your edit and leaves the split halves without a signature,
  which the engine then dereferenced. Authors now come from the commit itself. (#21)
- **Blame knows when there is nothing to blame.** An untracked or newly staged file
  has no commits, so the Blame entry in the file menu and the diff header's Blame
  button are disabled with a hint instead of erroring, and the engine says so plainly
  for a path missing from a commit. (#21)
- **Stage hunk works on every hunk, not only the first.** Staging or unstaging a
  later hunk in a file with several changes failed with "hunk did not apply": the
  isolated hunk kept line numbers from the full diff that libgit2 could not match.
  The hunk is now anchored on the lines the index actually has. (#22)
- **Remote branch tooltips say what double-click does.** A remote branch row or
  chip used to promise "double-click to checkout"; it now says the local branch is
  checked out from it and fast-forwarded when it is behind, which is what happens.
  (#20)
- **Switching tabs fetches again.** The fetch that runs when you open or switch to a
  repository tab fired before the repository's remotes were loaded, found none and
  gave up until the next auto fetch interval. It now waits for the remote list, so
  the status bar's "Fetched just now" is true right after a tab switch. (#20)
- The commit and working copy file menus said "Show in Finder" on Linux and
  Windows; they say "Show in file manager" there. (#18)
- On Windows the command line tool installed into a folder that was never on PATH,
  so `akg` could not be found. Install now adds that folder to the user PATH and
  uninstall removes it. On macOS, when the install falls back to `~/.local/bin`,
  the Settings card says how to put it on PATH.

## [0.13.0] — 2026-09-12

The terminal and editor release. `akg` opens or clones a repository from the shell,
your editor opens from AngKorGit, blame joins file history with a commit list to
travel through, and pull finally follows your rebase setting. Two community reports
and one pull request shaped it.

### Added
- **Open or clone a repository from the terminal.** Settings → Git (or the command
  palette) installs an `angkorgit` command with a short `akg` alias. `akg` and
  `akg open [path]` open a local folder; `akg clone [-b branch] <url>` opens the
  clone dialog with the URL, folder and branch filled in. `akg --help` lists the
  commands.
- **Blame.** File history now has a Diff / Blame toggle. Pick a commit on the left
  and the blame pane shows the file as it was then, every line with who changed it,
  when, and in which commit; a "Working copy" row at the top blames the file on
  disk with uncommitted lines marked. Open it from the diff header, from a file's
  right-click menu in the working copy or a commit, or from the palette with
  "Blame…". Hover a line to light up every line from the same commit, click the
  author to jump to that commit in the graph, and right-click to blame the file at
  that commit or just before it.
- **Open in your editor.** Settings → Git lists the editors installed on your
  machine (VS Code, Cursor, Zed, Sublime Text, the JetBrains IDEs, Xcode, GNOME
  Builder and more). The toolbar gets an "Open in <editor>" button whose menu
  offers every detected editor, the palette has "Open repository in <editor>",
  and file rows in the working copy and the commit view open a single file.
- **Pull with rebase.** Pull now follows `pull.rebase` from your git config, so a
  `rebase = true` setup gets a linear history like it does in the terminal. The
  Pull button has a menu to pick merge or rebase for one pull, and the palette
  has "Pull with rebase".
- **The status bar says when the repository was last fetched.** Switching to a
  tab already fetched its remote, but nothing showed it. "Fetched 2m ago" now sits
  next to the branch, and hovering it tells you the exact time and how often the
  auto fetch runs.
- **Right-click on a commit's files.** Files in the commit view now have the same
  menu as the working copy: edit, file history, open in an external app, show in
  Finder, copy the relative or the absolute path. Stash files keep their Apply
  entries at the top.
- **Crowded ref columns expand on hover.** When a commit carries more refs than fit
  next to it, hovering its chips (or clicking the `+n` badge) stacks every branch and
  tag in place, one per line, as real chips: double-click to check out, right-click
  for the same menu a visible chip gets. That menu also offers "Reset … to this…" on
  a remote chip whose local branch has drifted ahead, so a folded origin ref can be
  reset from there.
- **Pull requests are checked for tool-generated commit trailers.** A CI job fails
  when a commit carries `Co-authored-by` lines from coding tools or a "Generated
  with" footer, and the contributing guide says so.

### Security
- react-router-dom 6.30.6, fixing an open redirect in `<Link>` and `useNavigate`.

### Fixed
- **The checked-out branch is always the visible chip.** When several local
  branches sit on the HEAD commit, the graph used to show whichever came first and
  gave it the tick, so the branch you were actually on could hide behind `+1` while
  its neighbour looked checked out. The current branch now sorts first and is the
  only one marked.
- **↑/↓ in the working copy list now move the diff.** After clicking a changed
  file, the arrow keys only moved the highlight and the diff stayed on the file you
  clicked. They now open the previous or next file, like the commit file list.
- **Cloning from inside a repository opens the clone.** The Clone entry in the
  repository switcher used to finish with a toast and leave you in the repository
  you started from. The new one now opens in its own tab.
- **Pushing a branch that is already up to date no longer pushes.** The toolbar
  Push, ⌘P and the branch menu used to send the push anyway and toast "Pushed
  <branch>", so hosts that react to every receive-pack started CI for nothing.
  When the tip matches the remote-tracking branch AngKorGit now says the branch
  is already up to date and never contacts the remote, like `git push` (#17).

## [0.12.0] — 2026-09-10

The find and fix release. Searching the graph now finds instead of filters, so
the lanes stay put while you step through matches by message, hash or author. The
conflict resolver was rebuilt around how people actually use it: predictable pick
order, a keyboard, one file flowing into the next, and nothing lost to a stray
Escape. A branch tip pushes from its own menu, a file's history opens the whole
commit, and the first community reports are fixed: Linux tokens survive a restart,
reconnecting an account works, and the panels stop where they should when dragged.

### Changed
- **Conflict resolver, reworked around how people actually use it.** Picked lines
  now land in the result in file order (all of A, then all of B) no matter which
  you clicked first. A conflict's side checkbox shows a dash while only some of its
  lines are taken, each conflict header says "resolved" or "edited by hand", and
  unresolved blocks in the result carry a small "Conflict n · unresolved" tag so a
  dimmed preview is never mistaken for a choice. The split between the two sides
  and the result is draggable. The keyboard works: ↑/↓ move between conflicts, A
  and B take a whole side for the current one, ⌘⏎ marks the file resolved, Escape
  closes. Marking a file resolved opens the next conflicted file by itself (a file
  switcher in the header lets you jump around), and the last one tells you how to
  finish the merge, rebase or cherry-pick. Hovering "current" and "incoming"
  explains which side is which, including the swapped meaning during a rebase.

- **Search finds, it no longer filters.** Typing in the commit search keeps the
  graph exactly as it is and jumps to the first match. A "n of m" control next to
  the box steps through the matches (Enter and ↓ forward, Shift+Enter and ↑ back),
  every match carries a thin marker on its left edge, the active one glows, and
  Escape clears the search. Hashes, prefixes and message text all go through the
  same search, so "Commit not found" is now simply "No matches". Clicking another
  commit keeps the search so you can carry on stepping. The author box works the
  same way, alone or together with the text, so the graph never collapses into a
  flat list any more.
- **Push from the graph.** Right-clicking the tip commit of a local branch offers
  "Push <branch>" with the ahead count, using the branch's upstream remote. The
  branch chip's own Push entry now goes through the same flow, so a repo-bound
  profile is applied first, as it is from the toolbar.

- **Open the whole commit from a file's history.** Each row in the file history
  panel has an open-commit button on hover, a right-click menu, and responds to
  double-click: the panel closes and the graph jumps to that commit with all of its
  files in the inspector. (#9)

### Fixed
- **Linux: tokens now live in the desktop Secret Service** (GNOME Keyring, KWallet)
  instead of the kernel keyring, which forgot them between sessions. Accounts whose
  token is gone are flagged "Token missing from the keychain" with a Reconnect
  button as soon as the check runs, and pull request loading says the token is
  missing rather than claiming no account is connected. Building on Linux now needs
  `libdbus-1-dev`. (#7)
- "Reconnect with a new token…" on an account did nothing when the account form was
  hidden. It now opens the form prefilled with the provider, host and username and
  puts the cursor in the token field. (#8)
- Closing the conflict resolver, switching files or pressing Escape with picks or
  hand edits in progress used to drop them silently. It now asks first, and the
  hand-written whole-file result can no longer be discarded with one stray click.
- ⌘⏎ and ⌘Z inside the conflict resolver reached the commit box and repo undo
  underneath it.
- The inspector could be dragged past its minimum width until it vanished, with no way
  to bring it back short of switching repositories. It now stops at its minimum; only
  file history still folds it away, and it returns at the width it had.
- Dragging the sidebar shut and then back open in the same gesture left an empty
  column where the sidebar should be until the toggle button was pressed.

## [0.11.0] — 2026-09-07

The working-copy release. Stashes become first-class: stash only the files you
pick, see every stash as its own row in the graph, and apply single files back
without popping the whole thing. The working copy learns multi-select, discard
for staged files and a path filter, the diff follows your editor as you type,
and the keyboard carries you from the graph into a commit's files and back.
The branch you stand on is unmistakable in the sidebar and the graph, a stale
local branch fast-forwards when you check out its remote, and the sidebar no
longer starts hidden after a relaunch.

### Added
- **Filter files by path.** A search icon in the inspector header opens a filter
  box above the working copy lists or a commit's file list. Type part of a path
  (several words narrow it further, case does not matter) and only matching
  files stay, with an "n of m" count in each header. Escape clears it, then
  closes it. The box takes focus only when you open it, never when the panel
  redraws, so the graph keeps its arrow keys. (#5)
- **File history from the diff.** The diff header carries a history button, so the
  file you are reading is one click away from every commit that touched it — no
  detour through the file's menu or the command palette.
- **Reset a branch to its remote in one click.** When a local branch and its
  remote have drifted apart, their chips sit on different commits in the graph.
  Double-clicking the remote one now asks whether to move the local branch onto it with
  a hard reset — naming the commits that would be lost — or cancel. A branch that
  is not checked out is checked out first, and both steps can be undone. The
  prompt only appears when the local branch has commits of its own; a branch
  that is merely behind is checked out and fast-forwarded instead.
- **Stash selected files.** Right-click a file in the working copy and pick
  "Stash this file…", or shift-click / ⌘-click several files and stash, stage,
  unstage or discard them together from the same menu. The dialog lists the
  files and everything else stays in place. Works for staged, unstaged and
  untracked files, and the stash holds exactly those files even when other
  files are staged. Popping a stash also works while other changes are staged.
- **Restore single files from a stash.** Click a stash in the sidebar and its
  files appear in the inspector, untracked ones included. Tick the files you
  want (shift-click for a range, or Select all) and apply them together, or
  right-click a single file and apply just that one. The stash itself stays put, so the
  rest is still there when you need it.
- **Discard staged files too.** Staged rows now carry the same hover discard
  button as unstaged ones, and the row menu and the multi-select menu offer it
  as well. Each list header keeps its primary action and a quiet trash icon
  for "Discard all", which asks before touching anything. Discarding a staged file puts
  it back to the last commit, index and working copy alike; a newly added file
  is removed.
- **Stashes in the graph.** Each stash now appears as its own row next to the
  commit it was taken from, with an archive icon in place of the avatar and a
  dashed chip carrying its message. Click the row to see the stashed files,
  right-click the row or the chip to apply, pop or drop it.
- **Keyboard flow from graph to diff.** With a commit selected, → opens its
  first file in the diff view and moves focus to the file list, ↑/↓ step through
  the files, and ← closes the diff and puts you back on the same commit in the
  graph. The working copy list answers the same keys.
- **Lane color band is optional.** The Graph display menu gets a "Lane color
  band" switch, on by default, for anyone who prefers a plainer graph.
- **Pop from the toolbar.** A pop button sits beside the stash button. Its
  tooltip names the latest stash and one click restores it. The command palette
  gets the same "Pop latest stash" entry.

### Changed
- The lane-colored band behind each commit avatar now ends on a soft rounded
  edge instead of fading into nothing.
- The branch you are standing on is now unmistakable: the sidebar row carries the
  accent tint, a gold bar on its left edge and a bolder name, and its chip in the
  graph is filled solid instead of tinted like every other branch — no more
  hunting for the tick.
- **Checking out a remote branch brings your local branch up to date.** When a
  local branch of the same name already exists and is simply behind the remote,
  checkout now fast-forwards it to the remote's commit (and sets the upstream if
  it was missing) instead of silently switching to the stale local branch. A
  local branch with its own commits is left alone, as before.

### Fixed
- The file summary above a commit's file list stays on one line, as colored
  marks with counts, instead of wrapping when a commit touches files in every
  way at once.
- **The sidebar no longer starts hidden after a relaunch.** Quitting with a diff
  open saved the folded sidebar layout, and on the next launch that layout was
  mistaken for you closing the sidebar. It now reopens as you left it, and only a
  real drag on the divider counts as closing it.
- **The diff view follows your editor.** Editing a file that is open in the diff
  view (or staging a second hunk of it) now refreshes the diff in place as soon
  as the change lands on disk. Before, the diff only reloaded when the file's
  status kind changed, so you had to open another file and come back.

## [0.10.0] — 2026-09-05

The parallel-work release. Worktrees arrive as a first-class feature, so two
branches can live in two folders with their own graph, working copy and
terminal, and an AI agent can work in one while you keep going in the other.
Around it, a long polish pass: a calmer conflict resolver with line numbers
and in-place editing, an accordion sidebar with real empty states, graph
display options, a redesigned Settings, a commit box with summary and
description, and a welcome page that behaves like the rest of the app.

### Added
- **Worktrees.** A Worktrees section in the sidebar lists every working tree of
  the repository, main first, with its branch, an uncommitted-changes dot, a
  lock mark and a warning when the folder is gone. Click a row to open that
  worktree as its own tab. "New worktree…" (sidebar, command palette, a branch's
  "Open in new worktree…" or a commit's "New worktree from here…") creates a
  sibling folder named `<repo>-<branch>` on a new or existing branch and opens
  it. Removing confirms first, refuses a dirty folder unless you opt into
  deleting the changes, and a prune action forgets entries whose folder was
  deleted outside the app. Branches checked out in another worktree carry a
  marker in the Branches list and in the graph; checking them out switches to
  that worktree instead, because git allows one folder per branch.
- **Accordion sidebar.** Open sections take the room and scroll inside
  themselves, collapsed sections stay visible as slim headers pinned above or
  below, and short sections only take the rows they need. A collapse-all
  button beside the ref filter (and a palette command) folds everything, and
  sections remember whether you left them open.
- **Sidebar empty states.** Worktrees, Tags, Stashes and Remotes show a small
  card with one line and the relevant action instead of grey text.
- **Graph display options.** A menu in the graph header toggles branches and
  tags, commit message, an author name column, hash and date, remembered
  across launches, and a slim header row names each column.
- **Line numbers in the conflict resolver.** The A pane, the B pane and the
  Result each carry a gutter. A and B count through their own version of the
  file; the Result counts the file you are about to write and follows your
  picks and edits.
- **Commit box with summary and description.** Two fields in one group, styled
  like the commit shown in the inspector: Enter moves from the summary to the
  description, Backspace in an empty description goes back, ⌘⏎ commits from
  either, and the 50/72 counter sits on the summary line. The box is
  resizable from its top edge and remembers its height. Under the hood it is
  still one message, so drafts and generated messages keep working.
- **Welcome page.** Recent repositories are rows with an icon, a home-relative
  path, the time, and a menu with Open, Reveal in Finder, Copy path and Remove.
  Moved or deleted folders are marked "folder missing" instead of failing. The
  search box has focus on arrival and the arrow keys and Enter open a
  repository. A fresh install gets an empty state with Open and Clone, and the
  version with a "Check for updates" link sits in the footer.
- Click a hash in the graph to copy it; hover a relative time for the full
  date. An empty filtered graph offers "Clear filters".

### Changed
- **Conflict resolver.** Color is an accent, not a wash: thin colored edges
  instead of tinted panes, tint only on picked lines, a slim colored bar
  instead of bold letters in the Result. Each side of a conflict has one
  checkbox on its middle line that takes the whole side; other lines show a
  plus on hover and a tick once taken. Editing the Result happens in place,
  with the caret on the line you clicked and the line numbers following. The
  header shows the file with a progress bar, the A and B headers say current
  and incoming, blocks are numbered, the conflict navigation sits in the
  Result header, and the resolver opens as a solid editor surface.
- **Conflicts in the working copy** are their own section above Changes, in
  the same style as Changes and Staged, and conflicted files no longer appear
  a second time in the Changes list.
- **Settings.** Single controls sit on their title row. Profiles are cards with
  an avatar, an "In use" badge, a Use button, a confirmed remove, and a tidy
  list of linked accounts with a switch per account; adding a profile is a
  labeled form. Accounts are readable cards with a menu and a labeled connect
  form behind an "Add account" button; the credential-helper switch has its own
  row. The AI tab reports Reachable or Not reachable beside Test connection,
  shows detected CLI agents as cards, and lays prefix rules out as a small
  table. The card, field, row and empty-state primitives are shared by every
  tab.
- **Commit details** in the inspector: the close button moved into the panel
  header, long bodies fold behind "Show full message", author, time, hash,
  parents and refs share one card with the graph's ref icons, and the file list
  uses the working copy's letter badges and plain rows. Tree view has a fold
  button in each list's own header.
- **Graph.** Ref chips show whole labels inside a fixed column and fold the
  rest behind "+n"; a HEAD chip appears only when detached. Lanes are wider
  and compress evenly on busy histories so the graph column never grows past a
  fixed width. Commit nodes have a double ring and a soft lane-colored band
  toward the message. Merge commits read one shade quieter. Jumping to a
  commit lands with a short settle animation and a gold edge.
- **Every sidebar row** answers both the hover menu button and right-click
  with the same actions, including stashes, tags, pull requests and
  submodules. Each remote's folder row carries the remote actions; the
  separate list of remotes is gone.
- File rows in the working copy and commit details keep the file name whole
  and truncate the folder path first.
- Checking out a branch that another worktree holds is refused with a message
  naming that folder, matching the git CLI.

### Fixed
- Multi-line comments in diffs are highlighted as comments all the way
  through, and a `/*` glued to a word, such as the JSX text `feature/*`, no
  longer turns the rest of a diff into a comment.
- The terminal panel follows the app theme and accent instead of a fixed navy
  background, and updates live when the theme changes.
- The inspector keeps one width when a diff folds the sidebar away.
- The commit box keeps its resized height when switching repository tabs.
- The file watcher follows a linked worktree's own HEAD and index and the
  shared refs, so a worktree tab refreshes on commits made from a terminal or
  an AI agent in that folder.

## [0.9.0] — 2026-09-02

The backport release. Cherry-picking grew up: pick one commit or a whole
selection in one motion, and let every new commit carry git's standard
"(cherry picked from commit …)" reference so scripts and teammates can trace
where a change came from — written exactly as git itself writes it.

### Added
- **Cherry-pick can record its origin** (#4) — cherry-picking from the graph
  now opens a small dialog showing the commit, and a "Reference the source
  commit" option appends git's standard
  `(cherry picked from commit …)` line to the new message, exactly as
  `git cherry-pick -x` writes it (verified byte-for-byte against the git CLI,
  including trailer-block placement for messages ending in `Signed-off-by:`
  style footers). The choice is remembered across sessions, and the dialog
  confirms the pick with Enter or a click.
- **Cherry-pick several commits at once** — select multiple commits in the
  graph and the context menu offers "Cherry-pick N commits onto current
  branch". The dialog lists every commit, applies them oldest first, and each
  one gets its own origin reference. If a commit conflicts, the run stops
  there and tells you how many were applied and how many are waiting, so you
  can resolve, commit, and pick the rest.

## [0.8.0] — 2026-09-01

The fast release. AngKorGit now gets out of your way: launch lands on your
repositories in a fraction of the old splash time, half the code waits until
you actually need it, and the app stays quiet while you work in your editor.
A long list of paper cuts went with it, from text selections lost to the
right-click menu to avatars that vanished after viewing a diff, and short
commit hashes now jump straight to their commit.

### Changed
- **The app starts as soon as it is ready** — the splash screen now waits for
  the app, not a timer: launch lands on your repositories in a fraction of the
  old fixed two seconds, and with reduce motion enabled the splash is skipped
  entirely. The window's native background also matches the default theme, so
  launching no longer flashes the wrong color.
- **Half the code loads at startup** — the terminal emulator, the conflict
  resolver and the repository view now load on first use instead of at launch
  (the startup bundle dropped from 1.26 MB to 0.58 MB), and demo-mode data no
  longer ships in the desktop app at all.
- **The app stays quiet while you work elsewhere** — a file save no longer
  triggers ahead/behind computations for every tracking branch on every
  watcher tick; an open diff no longer refetches and re-renders on every tick;
  and selecting a commit ships a lightweight file list instead of the whole
  commit's diff text (the full diff loads per file, on demand).
- Typing a commit message no longer re-scans the changed-file list on every
  keystroke, the sidebar filter is debounced and capped, the command palette
  mounts at most 100 branch items, and the file history's commit list is
  virtualized.
- Graph reloads after a commit or watcher event keep the loaded pages and
  scroll position, and jumping to a commit hash fetches the target window in
  one request instead of paging sequentially.

### Fixed
- The commit actions no longer overflow a narrow working copy panel: with the
  merge-only "Abort merge" button present (or a wide "Commit N files" label),
  the Commit button was clipped at the panel edge — the action row now wraps
  onto extra lines instead.
- Searching a short commit hash (down to git's 4-character minimum, e.g. one
  copied from GitLab or GitHub) now jumps to the commit in the full graph the
  same way a full hash does, instead of switching to a filtered list. A short
  hex string that matches no commit falls back to plain text filtering, so
  searches like "added" keep working.
- Avatars no longer disappear from the graph after opening a diff and coming
  back: images restored from the browser cache could finish loading before
  their load handler attached, leaving them permanently transparent until the
  repository was reopened.
- Selected text in a diff no longer loses its highlight when the right-click
  menu opens: the selection stays visible while the menu is up and is restored
  after it closes, in the diff view and the file history view alike.
- Pressing Escape with a context menu open now closes only the menu — it used
  to also close the diff, editor or conflict view underneath it.
- Enter in confirmation dialogs now activates the confirm button instead of
  silently cancelling, and Enter submits the create tag, stash, rename branch,
  edit remote and clone dialogs (with double-submit guards).
- Switching repositories no longer shows the previous repository's branches,
  status and file lists while the new one loads; opening a repository from the
  welcome screen shows progress on the row. When a switch takes longer than a
  moment, the content area shows a themed loading overlay with the Angkor logo
  drawing itself and the repository's name — fast switches stay instant and
  never flash it.
- A failed history, commit, diff, file-history or file-list load now shows a
  visible error with a retry button instead of rendering as an empty state;
  a shell that fails to start writes the error into the terminal pane instead
  of leaving it blank.
- ⌘⏎ commits from anywhere, Esc closes the editor, the diff, the file history
  and the conflict resolver (which now also takes focus on open), and the
  working-copy file list is keyboard-navigable (arrows, Enter, Space).
- Reduce motion now disables all transitions and animations, including the
  splash logo draw and smooth scrolling in the diff minimap and conflict
  resolver.
- Long paths and branch names no longer push buttons out of the conflict
  resolver header, terminal bar, welcome rows and sidebar; empty sidebar
  sections say so instead of rendering a blank body; hover-only row actions
  become visible when focused with the keyboard.
- Accounts re-checks run in parallel and show an explicit "could not check"
  state instead of silently keeping the last known one, AI provider keys are
  migrated to the keyring once instead of on every launch, and checking for
  updates shows a pending toast.

## [0.7.0] — 2026-08-28

The pull request release. AngKorGit now closes the loop between your local
branches and the forge they live on: open pull requests appear in the sidebar,
check out locally in one move, and new ones are created from inside the app
with reviewers attached, on GitHub, GitLab and Bitbucket Cloud alike. The
commit search also learned the move everyone expects: paste a hash and the
graph takes you straight there.

### Added
- **Pull requests in the app** — a new sidebar section lists the open pull
  requests (GitHub, GitLab, Bitbucket Cloud) for the current repository's
  remote, using the hosting account already connected in Settings →
  Authentication. Each entry shows its number, title and draft state; the row
  menu checks the pull request out locally (same-repo branches get proper
  tracking, fork PRs land on a `pr/<number>` branch via the forge's pull
  ref), opens it in the browser, or copies its URL.
- **Create pull requests without leaving AngKorGit** — the status bar button,
  palette command and sidebar "+" now open an in-app dialog when a connected
  account matches the remote: pick the target branch (pre-selected from the
  forge's default branch), write or AI-generate the description, optionally
  mark it as draft, and the created pull request opens with one click.
  Without a connected account the button keeps opening the pre-filled
  browser page as before.
- **Request reviewers while creating** — the create dialog lists the
  repository's members (GitHub collaborators, GitLab project members,
  Bitbucket workspace members) in a multi-select with their avatars, and the
  chosen people are asked for review as part of creation. Your own connected
  account is left out of the list, and the member list is remembered for the
  session so reopening the dialog is instant.
- New Settings → Git toggle "Pull requests": turn it off to hide the sidebar
  section and stop fetching pull requests entirely, for people who don't use
  them. The create button then falls back to the pre-filled browser page.
- **Searching a commit hash jumps to it in the graph** — pasting a hash (7 to
  40 hex characters, short or full) into the commit search no longer filters
  the view down to that single row: the graph loads up to the commit, scrolls
  it to the center, selects it and marks it with a highlight, so the commits
  around it stay visible. Clicking any other commit clears the highlight and
  the search box, Enter re-runs the jump, and a hash that doesn't exist keeps
  the graph untouched with a small "Commit not found" note instead of
  emptying the view. Text searches still filter as before, and ⌘F focuses
  the commit search whenever no diff is open (a diff keeps its find bar).

### Fixed
- With many repository tabs open, the tab bar's horizontal scrollbar covered
  the bottom half of the tabs. The scrollbar is hidden now (the strip still
  scrolls), the mouse wheel scrolls the tabs, and the active tab scrolls
  itself into view.

### Changed
- Forge API calls run through the Rust engine, which attaches the connected
  account's token from the OS keychain — tokens never reach the webview, and
  requests are only allowed to the remote's own host (or its api subdomain).
- Repositories with several remotes talk to the right forge: the pull request
  list and create dialog follow the current branch's upstream remote (falling
  back to `origin`), instead of whichever remote happens to be listed first.
  GitHub validation errors now spell out the failing field, so "Validation
  Failed" on a branch that only exists on another remote explains itself.
- Every forge loading state shows the AngKorGit mark drawing itself, matching
  the AI panels.
- A pull request list that cannot be fetched shows one short line ("Could not
  reach <host>, check your network or VPN") with click-to-retry, instead of
  dumping the raw request error into the sidebar; the full detail stays in the
  row's tooltip. Self-hosted GitLab instances served over plain http work now:
  when https fails at the transport level, read requests retry over http (the
  same way account verification already does) and the working scheme is
  remembered; writes never retry, so a merge request can't be filed twice.
- Switching repository tabs no longer flashes a loading state in the pull
  requests section: each repository's list is cached for the session, shows
  instantly on return, and refreshes quietly in the background when stale.
- Create dialog polish: Enter on the title (or ⌘Enter in the description)
  creates the pull request, an empty target branch list explains that a fetch
  is needed instead of silently disabling the button, and double-clicking a
  pull request in the sidebar checks it out — the same gesture branches use.
  Bitbucket lists are now ordered by most recently updated like the others.

## [0.6.6] — 2026-08-23

The review release. AngKorGit now gives your staged changes a second pair of
eyes: one click asks your AI for a real code review, shaped by your team's
conventions, running in the background while you keep working, and stoppable
the moment you change your mind. AI answers everywhere got the same care: a
full-size reading view, proper formatting, and the AngKorGit mark drawing
itself while you wait.

### Added
- **AI review before you commit** — a Review button next to Commit asks your
  configured AI to look over the staged diff and lists concrete issues (bugs,
  edge cases, missing tests) ordered by severity, in a dismissible panel above
  the commit box. Long reviews open in a full-size reading view with one
  click, and bold or code formatting in the AI's answer renders properly
  instead of showing raw markers. While the AI works, the panel shows the
  AngKorGit mark drawing itself alongside rotating status notes, with a stop
  button if you change your mind. Reviews and commit explanations keep
  working in the background: click around the graph while one runs and the
  result is waiting when you come back. Explanations open in the same
  full-size reading view as reviews, and every AI action shows the AngKorGit
  mark while it thinks — and every one of them can be stopped mid-flight if
  it takes too long. Works with every provider the commit
  message generator supports, including local CLI agents and Ollama. The
  review never blocks anything: it is advice, the commit stays yours.
- **Your conventions, the AI's checklist** — tell the reviewer what your team
  cares about in Settings → AI (naming rules, framework do's and don'ts, how
  strict to be) and it applies everywhere. For per-project rules, commit an
  `.angkorgit/review.md` to the repository: its content is picked up
  automatically for that repository and shared with everyone on the team,
  and project rules win over your global ones when they disagree.

### Fixed
- **Silent empty AI responses** — when an OpenAI-compatible or Ollama
  provider answered with empty content (some reasoning models leave the
  content field blank), AI features quietly produced nothing: no commit
  message appeared and the review panel showed up empty. Empty responses
  now surface as a proper error instead.

## [0.6.5] — 2026-08-23

The signing release. Commits made in AngKorGit finally carry your signature:
if your git config says sign, the app signs — SSH or GPG, the same key and the
same rules as your terminal, with nothing to set up in the app. Alongside it,
the AI settings grew a real model picker and the repository switcher learned
to scroll.

### Added
- **Commit signing** — commits, amends and merge commits made in AngKorGit now
  honor your existing git signing setup with no configuration inside the app:
  if `commit.gpgSign` is on, the engine signs with your SSH key
  (`gpg.format=ssh`, via `ssh-keygen -Y sign`) or GPG key (via `gpg`), reading
  `user.signingKey`, `gpg.program` and `gpg.ssh.program` exactly like git does.
  Signing failures block the commit with an error that names the actual cause
  (missing key, passphrase needs ssh-agent, gpg needs a graphical pinentry)
  instead of hanging or silently committing unsigned.

### Fixed
- **Repository switcher with many repos** — the dropdown grew past the bottom
  of the window with no way to scroll, hiding repositories and the "Open
  repository…" action. The repository list now scrolls inside the menu while
  the open/clone/profile actions stay pinned and always reachable.
- **Pick AI models from a list** — the AI settings no longer make you type
  model names from memory: a "Load models" button fetches what your API key
  (and custom base URL) can actually access — OpenAI-compatible endpoints
  including Groq, Ollama and LM Studio, plus Anthropic and Gemini — and shows
  them as a click-to-select list. The field stays editable, so custom and
  self-hosted model names keep working.

## [0.6.4] — 2026-08-21

The tidy-up release. Long file paths stop escaping their popups and start
reading properly, hovering any file shows you where it actually lives, opening a
diff gives it the full window, and the branch list finally forms a straight column
instead of nudging the checked-out branch sideways.

### Added
- **Hover a file to see its full path** — working-copy rows had no tooltip at
  all, so a path that truncated gave you no way to read the rest of it; commit
  file rows only had the plain system tooltip. Both now show the app's own
  tooltip with the complete path, placed beside the row rather than over it, so
  it never covers the file you are about to click.

### Changed
- **Opening a diff gets out of its own way** — the branch sidebar now folds away
  when you open a diff, giving the file the full width, and toggling the sidebar
  back on always closes the diff and returns you to the graph, whether the diff
  hid the sidebar or you had already hidden it yourself.
- **Confirmations show the path in its own panel** — the file path used to be
  quoted inside the sentence (and inside the "Delete …?" heading), which turned
  a deep path into a three-line title broken mid-word. Titles are short again
  and the path sits in a monospace panel below, wrapping at directory
  boundaries with the folders dimmed and the filename bright.
- **Branch names line up in the sidebar** — the checkmark on the checked-out
  branch used to sit inline and shove that one name to the right, so a branch
  folder read as a ragged list. The tick now lives in its own fixed slot at the
  left, which also lines every branch name up with the folder name above it.

### Fixed
- **Long file paths no longer bleed out of confirmation dialogs** — discarding
  a change to a deeply nested file showed the path running straight past the
  edge of the "Discard changes?" popup, because a path has no spaces to wrap
  at. Both the title and the body of every dialog now wrap anywhere in a long
  word, so the whole path stays inside the box — this also covered the
  "Delete <path>?" confirmation, which had the same fault (#2).

## [0.6.3] — 2026-08-20

The quiet release, for Windows. Fetching, pulling and pushing no longer flash
a terminal window across your screen and pull the keyboard out from under
whatever you were typing in — the small helper processes the app runs now stay
properly invisible.

### Fixed
- **Windows: no more console window flashing during remote operations** — on
  Windows, fetching, pulling, pushing or letting auto-fetch run would flash a
  PowerShell/terminal window on screen for a moment and steal keyboard focus
  from whatever you were typing in. Every helper process the app runs (the
  `git credential` handshake, `ssh-keygen`, the AI CLI probes, open/reveal in
  file manager) is now launched with `CREATE_NO_WINDOW`, so it stays invisible
  (#1).

## [0.6.2] — 2026-08-18

The right-there release: clicking a file now drops you directly on its first
change — no scroll animation, no travel from the top — and long file paths
truncate their folders instead of their filenames, so the part you actually
read always stays visible.

### Changed
- **Diffs open directly at the first change, no scroll animation** — clicking
  a file used to animate the scroll from the top of the diff down to the
  first change; the diff now simply appears already positioned there,
  GitKraken-style. The prev/next-change buttons (`N`/`P`) keep their smooth
  glide, since there the motion shows where you jumped.

### Fixed
- **Commit file lists keep the filename visible** — long paths in a commit's
  file list used to truncate from the right, cutting off exactly the part
  that matters (`Shop/Main/dbo/Stored Procedures/Order…`). The directory now
  truncates instead, dimmed GitKraken-style, so the filename always shows in
  full (`Shop/Main/dbo/Stored…/Orders_ApplyCustomerStatus.sql`),
  matching how the working-copy list already renders paths.

## [0.6.1] — 2026-08-17

The resolving release: the conflict resolver becomes a direct-manipulation
editor — click any result to edit it in place, take whole sides per conflict,
navigate with a GitKraken-style pill that keeps both panes in sync — merges
can be aborted right where you commit, and diffs open on the first change
instead of the top of the file.

### Added
- **Per-conflict hand editing** — click any conflict's result in the Output
  pane (resolved or not) and it turns into an inline editor: unresolved
  conflicts prefill both sides so the code can be aligned/merged, resolved
  blocks prefill the picked lines. Edits apply live as you type, Esc cancels
  the typing, clicking away keeps it, and nothing touches the disk until
  "Mark resolved". Edited lines carry a pencil marker, count toward the
  resolved total, and a hover undo button discards an edit back to the
  checkbox picks; the whole-file editor behind the header pencil still works
  as before.
- **Per-conflict "Take all A" / "Take all B"** — each conflict block carries
  its own take-a-whole-side checkboxes, so one click resolves that conflict
  without ticking line by line (the pane-header checkboxes still take a side
  for every conflict at once).
- **Abort merge next to the commit button** — during a merge the commit box
  shows an "Abort merge" button beside Commit (with the merge message already
  prefilled), and it stays visible even when the status is otherwise clean;
  the toolbar state badge menu still works and both paths now clear the
  prefilled merge message.
- **Diffs open at the first change** — clicking a file in the working copy or
  a commit now scrolls the diff straight to its first changed lines instead
  of the top of the file, and `N` / `P` step to the next / previous change
  from the keyboard (joining `[` / `]` for previous / next file, all now
  listed in the Shortcuts reference).

### Changed
- **Conflict navigation moved to the Output divider** — a centered
  "Conflict n of m" pill with prev/next arrows floats between the panes and
  the Output, GitKraken-style, instead of living in the window header; the
  resolver also auto-jumps to the first conflict on open and the arrows show
  even for a single conflict.
- **Quieter unresolved markers** — unresolved conflicts in the Output show
  the conflict's own content dimmed behind a red stripe (base version when
  the file has diff3 markers, side A otherwise) instead of a wordy red
  banner; a section resolved as a deletion shows a "(section deleted)" row
  instead of disappearing.

### Fixed
- **AI conflict explanations were invisible** — the ✨ button's answer used to
  render below the entire file at the bottom of the A/B panes, so clicking
  appeared to do nothing. The explanation now opens in a floating panel over
  the panes, with an immediate "Explaining conflict…" state while the AI
  works and a dismiss button.
- **Conflict resolver Output pane now follows the work** — picking lines or
  editing a conflict auto-scrolls the Output pane to that conflict's result,
  and the prev/next navigation keeps both panes in sync.
- **Hand edits preserve CRLF line endings** — editing a conflict in a
  Windows-authored (CRLF) file no longer rewrites that block with LF-only
  lines.
- **Hand-edit safety** — Esc now reverts the editor's typing instead of
  silently keeping it (a stray keystroke can no longer mark a conflict
  resolved with both sides duplicated), an emptied edit now previews and
  saves consistently as a deleted section, cancelling a "replace hand edits?"
  dialog no longer half-applies the replacement, and files that legitimately
  contain `<<<<<<<` mid-line no longer block "Mark resolved".

## [0.6.0] — 2026-08-16

The identity release: work and personal finally live side by side — profiles
bind a commit identity and hosting accounts to each repository so the right
name and the right token are used automatically, expired tokens announce
themselves instead of breaking pushes silently, and the diff view learns to
walk files.

### Added
- **Profiles** — identity profiles grew into full work/personal profiles: each
  bundles a commit identity (name + email) with the hosting accounts to use
  per host. A repository is assigned to one profile — asked once on the first
  commit or push when more than one profile exists, silent when there is only
  one — and the assignment lives in that repo's local config, so it can never
  be forgotten or leak to other repositories. The toolbar shows the assigned
  profile next to the branch name; switch it any time from the repository menu
- **Multiple accounts per host** — connecting a second account for the same
  host (work + personal GitHub) no longer deletes the first. Accounts are
  identified by host and username, each token has its own keychain entry
  (existing entries migrate automatically), one account per host is marked
  default, and if the server rejects the chosen account the other account for
  that host is offered before giving up
- **Account health checks** — opening Settings → Authentication re-verifies
  each stored token against its provider. Expired or revoked tokens show a
  clear warning with a one-click Reconnect that prefills everything except the
  new token; GitHub and GitLab tokens with a known expiry date show
  "expires in N days" before they die
- **Previous/next file navigation in the diff view** — arrows and `[` / `]`
  step through the files of a commit or the working copy without going back
  to the file list, with an "n of m" position indicator
- **"Create pull request" in the status bar** — whenever the current branch is
  a feature branch on a recognized forge, a quiet button in the footer (and a
  command palette entry) opens the pre-filled pull/merge request page on
  GitHub, GitLab (including self-hosted), or Bitbucket — there when you want
  it, silent when you don't

### Fixed
- A failed push or fetch on a host with a connected account now says that the
  account's token may have expired and points at Settings → Authentication,
  instead of a generic "credentials refused" message — and the account is
  marked unverified so Settings reflects reality

## [0.5.0] — 2026-08-15

The safety-and-speed release: interactive rebase lands, terminals and history
gain lifetimes, secrets move to the keychain, and a deep audit fixed every
bug it found — from a conflict-corrupting parser to app-freezing edge cases.

### Added
- **Interactive rebase** — right-click a commit in the graph and choose
  "Interactively rebase onto here…" to reorder, reword, squash, fixup, or drop
  the commits above it. The rebase is all-or-nothing: if a step would
  conflict, nothing is changed and the message names the commit to reorder or
  drop. Undo restores the previous state with one click
- **Select commits and squash them directly** — ⌘-click or shift-click to
  select several commits in the graph, then right-click for "Squash N
  commits" or "Drop N commits"; the rebase plan opens pre-filled so you can
  adjust the combined message and confirm in one click
- **Terminal sessions persist per repository** — switching to another repo tab
  and back reattaches the same shell with its scrollback and any running
  command intact. A session ends only when its repo tab is closed, the shell
  exits, or the app quits
- **File history covers the file's whole lifetime** — it loads 500 changes at
  a time with a "Show older changes" button instead of stopping at the 200
  most recent
- **AI API keys are stored in the OS keychain** instead of plaintext local
  storage, matching how hosting tokens are kept. Existing keys migrate
  automatically on first launch and are scrubbed from the old storage

### Fixed
- The "rebase" badge no longer sticks forever after a conflicted rebase was
  resolved by hand — the state badge in the toolbar is now a menu offering
  continue, abort, or "clear state, keep everything as is" for rebase, merge,
  cherry-pick, revert, and bisect states (previously the app had no way to
  continue or conclude a paused rebase at all)
- The conflict resolver no longer corrupts files whose content contains lines of
  8 or more marker characters (`========` dividers, setext/RST underlines) —
  markers are now matched at exactly 7 characters, and unresolved conflicts
  round-trip byte-for-byte, preserving diff3 base labels, CRLF line endings, and
  bare markers
- Switching repositories while a slow refresh or history load was still in
  flight could flip the app back to the previous repository, show one repo's
  history under another's header, or apply an older filter's results over a
  newer one — every async store action now discards stale responses
- The built-in terminal no longer kills your running shell on every commit,
  fetch, or file change — the session now survives refreshes and is only
  recreated when you switch repositories
- Pasting large input into the terminal (or a paused pager) could freeze the
  entire app — terminal, file, and watcher commands now run off the main thread
- Builds running inside the repository (`pnpm install`, `cargo build`) no
  longer cause a continuous refresh storm — the file watcher now ignores
  gitignored paths; changes arriving during a refresh trigger one trailing
  re-run instead of being dropped
- Merge, cherry-pick, and revert now check your git identity before touching
  the repository, so a missing user.name can no longer strand a repo
  mid-operation
- Force-pushing with tags no longer force-pushes the tags themselves
- Staging a broken symlink now stages it instead of deleting it from the index
- AI commit prefixes keep `$` sequences in branch names literal
- Undoing to an unknown reset mode is now rejected instead of silently
  performing a mixed reset

### Changed
- Large-repo performance: deep history scrolling no longer re-parses every
  skipped commit; the sidebar, working-copy lists, commit graph rows, and
  inspector re-render only when their own data changes; the selected commit's
  diff is no longer re-fetched while scrolling the graph; image diffs are
  capped at 10 MB per side instead of loading unbounded payloads; clone
  progress and AI requests generate less overhead
- The working copy's file lists are virtualized — a checkout touching
  thousands of files stays instant — and the conflict resolver virtualizes
  files over 1,500 lines, so a conflicted lockfile opens and scrolls smoothly
- Undo and redo of branch operations now verify the branch still points where
  it did — redoing a branch deletion can no longer discard commits made on a
  recreated branch

## [0.4.0] — 2026-08-11

Merging is the theme of this release: it now behaves the way the graph leads
you to expect, and explains itself along the way — dressed in new signature
themes and kept fresh by background fetching.

### Added
- **Angkor Dusk and Angkor Dawn signature themes** — a warm laterite dark and a
  sandstone light, with a kbach-inspired colonnade pattern (Angkor's baluster
  window columns) etched at low opacity into the welcome and splash screens.
  The ornament never appears behind the graph, diffs, or code, is invisible in
  every other theme, and your accent colour still applies on top. **Angkor Dusk
  is the default for new installs**; existing users keep their chosen theme
- **Auto fetch** — the app fetches from your remote in the background (Settings
  → Git, default every minute, also on window focus), so teammates' commits
  appear on the graph by themselves. Failures are silent and back off
- **Repository tabs can be reordered by drag and drop**, and the order is
  remembered
- **A GitKraken-style conflict resolver.** Sides A and B sit in aligned panes
  with a checkbox on every line — take a whole side from the pane header, or
  cherry-pick individual lines. The Output pane below shows the clean merged
  result with no `<<<<<<<`/`>>>>>>>` markers: picked lines carry an A/B tag in
  their side's colour (in the order you picked them) and unresolved sections
  show a clear placeholder. Hand-editing moved behind an explicit pencil
  button, with the same guards as before
- **Commit details show a change-type summary** — "M 72 modified · A 57 added ·
  D 1 deleted" instead of a flat file count, and each file row's icon is tinted
  by its change type, matching the working copy's A/M/D/R colour convention
- **Ahead/behind badges cap at 99+** in the sidebar, toolbar, and status bar —
  a branch 1172 commits ahead no longer stretches its row; hover tooltips keep
  the exact count where one exists
- **The commit box pre-fills git's merge message** ("Merge branch 'x' into y")
  after a conflicted merge, so finishing the merge is one click once conflicts
  are resolved — it never overwrites a message you already typed
- **The drag-and-drop dialog explains each action** — merge (records a merge
  commit), fast-forward (moves the pointer), rebase (replays commits, rewrites
  history) — so the choice is clear without knowing git terminology

### Changed
- **"Already up to date" now shows as an info toast, not a green success** —
  everywhere an operation can report it (merge, pull, fast-forward)
- **Explicit branch merges now always create a merge commit** (like GitKraken).
  Previously, merging a branch whose changes were already contained in the
  source fast-forwarded — the branch pointer moved with no visible
  "Merge branch 'x' into y" commit on the graph, which read as "the merge did
  nothing". Drag-and-drop merge and the "Merge into current" context menus now
  record a real merge commit; the drop dialog offers a fast-forward option —
  shown only when the target is strictly behind, like GitKraken. Pull still
  fast-forwards when it can

### Fixed
- **The graph now updates when only remote refs change.** A fetch that moved
  `origin/…` without touching your checked-out branch used to refresh the file
  status only — new remote commits and behind-badges never appeared until a
  manual reload
- **Graph avatars on the first lane no longer have their coloured ring clipped**
  on the left edge of the graph column
- **Merge and rebase now always target the branch, never a same-named tag.** In
  repositories with a tag named like a branch (deployment tags such as `demo` or
  `production` are common), merging that branch silently resolved to the old
  tagged commit — the merge reported "Already up to date" or merged stale
  content. The graph's branch filter had the same flaw, so sidebar clicks could
  show a tag's old history instead of the branch's. Branch names now resolve to
  `refs/heads/…`, then `refs/remotes/…`, before anything else
- **Fast-forward merges no longer discard uncommitted changes.** The
  fast-forward path used a force checkout, silently wiping local edits; it now
  uses a safe checkout and refuses (with an error) if local changes would be
  overwritten, matching git's own behaviour
- **Drag-and-drop merge/rebase reads the current branch from the repository**,
  not from possibly stale UI state, before deciding whether to check out the
  target branch first

## [0.3.0] — 2026-08-10

Connecting to a remote is the theme of this release. Several controls looked
like they worked and did not; those are fixed or gone.

### Added
- **An SSH card in Settings → Authentication**: toggle the SSH agent, browse for
  a private key instead of typing a path, show and copy the matching public key
  (the thing you paste into GitHub/GitLab/Bitbucket), and generate a new ed25519
  key without leaving the app. Generation always picks a free filename, so an
  existing key can never be overwritten
- **A toggle for the system credential helper**: turn it off to stop AngKorGit
  falling back to credentials saved by git or another client, so a configured
  account can be tested on its own

### Changed
- **Settings → Accounts is now Settings → Authentication**, holding both hosting
  accounts and SSH keys. Which credential applies was the most confusing thing
  about connecting to a remote — the tab now states it plainly (`https://`
  remotes use accounts, `git@` remotes use SSH keys). The Git tab keeps committer
  identity and profiles

### Fixed
- **Bitbucket accounts now use API tokens**: Bitbucket Cloud removed app
  passwords on 2026-07-28, so the tab pointed at a dead page and asked for a
  credential that no longer exists. The link now opens the Atlassian API token
  page, the hint names the required `read:repository:bitbucket` +
  `write:repository:bitbucket` scopes, and the username field asks for the
  Atlassian account email
- **Connecting an account verifies the token instead of always claiming success**:
  every row showed a green tick whether or not anything had been checked, and
  Bitbucket and other hosts saved any typed string as valid. Tokens are verified
  against the provider before saving where the provider supports it, the tick
  appears only for verified accounts, and unverified ones are labelled as such.
  Bitbucket verification also detects the real Bitbucket username from the
  Atlassian email, so the stored username is the one git actually needs
- **The "SSH private key" setting now does something**: present since the first
  commit, its value was never sent to the git engine — only `~/.ssh/id_ed25519`
  and `~/.ssh/id_rsa` were ever tried, so anyone with a differently-named key
  entered a path, saw no error, and still could not authenticate. The configured
  key is now tried ahead of the defaults, `~` is expanded, and each retry advances
  to the next candidate instead of re-offering the first one forever
- **AI provider settings survive switching providers**: model, base URL and API
  key were one shared record, so trying another provider for an hour and
  switching back meant re-entering everything. Each provider keeps its own
  settings now, restored on switch and across restarts. This also stops one
  provider's API key being sent to another
- **"Reduce motion" now reduces motion**: the toggle was stored and never read.
  It now disables the app's movement animations (dialogs, fades, slides, the
  diff caret, Framer Motion) — scoped to exactly those, so enabling it costs
  nothing while scrolling — and it defaults to your OS reduce-motion preference
  on first run
- **Several SSH keys work without the agent**: only the configured key plus
  `~/.ssh/id_ed25519` and `~/.ssh/id_rsa` were ever offered, so a second key
  under any other name was never tried. The other keypairs in `~/.ssh` are now
  offered too, up to five in total (servers refuse after a handful of failed
  attempts). Note that AngKorGit does not read `~/.ssh/config` — `Host` and
  `IdentityFile` rules that work in your terminal do not apply here; use the
  SSH agent for per-host keys
- **OpenCode installed the recommended way is now detected**: the official
  installer puts the binary in `~/.opencode/bin` and adds PATH only to `.zshrc`,
  which neither the well-known-locations scan nor the login-shell fallback could
  see. That directory — plus pnpm's global bin and mise shims — is now scanned
  directly
- **Plan-limit and permission failures are explained**: HTTP 402 and 403 from a
  remote surfaced as raw libgit2 text (`unexpected http status code: 402;
  class=Http (34)`). They now carry a plain description and the error codes
  `plan_limit` / `forbidden`
- **Clone dialog describes authentication accurately**: it credited only the SSH
  agent and credential helper, never mentioning saved accounts — the first
  credential source the engine tries

### Removed
- **Settings that did nothing**: the "Git executable" field claimed to configure
  the built-in terminal but was read by no code (the terminal spawns your shell),
  and an unused `githubUser` value sat in stored settings. Both are gone, along
  with the Advanced card that held them and an unused `repo_discover` IPC command

## [0.2.0] — 2026-08-09

### Fixed
- **AI explanations no longer stick to the wrong commit**: selecting a
  different commit (or conflict file) clears the previous "Explain with AI"
  result instead of showing it under the new selection; an in-flight
  explanation can no longer land on a commit you've already navigated away from
- **AI explanation panels no longer clip long lines**: unbreakable tokens
  (long paths, URLs) in "Explain with AI" output and commit bodies now wrap
  instead of overflowing the inspector/conflict panels, and the assistant is
  instructed to answer in plain text (no raw markdown syntax on screen)
- **Commit message drafts no longer leak between repositories**: the draft (and
  the amend checkbox) was plain component state, so switching tabs/repos showed
  one project's unfinished message in another project's commit box. Drafts are
  now stored per repository path — each repo keeps its own draft, drafts survive
  app restarts, and committing clears only that repo's draft.

### Added
- **Customizable commit message style**: Settings → AI Assistant now has a
  "Commit message style" section — pick Conventional commits, Plain summary, or
  describe your own convention in plain words. Branch prefix rules
  (`staging → [support]`, `feature/* → [{suffix}]`, tokens `{branch}`,
  `{suffix}`, `{ticket}`; first match wins) are enforced by AngKorGit itself
  after generation, so the prefix always holds even if the model ignores it. A
  live preview shows what the current branch would produce. The style config is
  structured per capability so future AI features (e.g. code review) can carry
  their own conventions.
- **AI features without an API key — use the AI CLI you already have**: a new
  "Installed AI CLI" provider in Settings → AI Assistant detects Claude Code,
  Codex CLI, Gemini CLI, OpenCode and Antigravity CLI (`agy`, model overrides
  like `gemini-3.1-pro-high`) on your machine and runs them locally for
  commit messages, diff explanations, conflict help and reviews. Requests go
  through the CLI's own login and quota — AngKorGit stores no key and sends
  nothing anywhere itself. Each request is a one-shot prompt executed in a
  neutral directory (Codex runs sandboxed read-only), with a timeout and
  ANSI-clean output parsing; an optional model override passes through to the
  CLI. Detection survives Finder-launched sessions (GUI apps don't inherit the
  shell PATH) via well-known install locations plus a login-shell fallback.

## [0.1.3] — 2026-08-09

### Fixed
- **Filtered graph no longer explodes lanes**: searching commits or filtering
  by author renders a clean flat results list — one aligned avatar column with
  ref badges inline — instead of dots drifting endlessly to the right over the
  commit messages (parents outside the filter used to open a new lane per
  commit that was never freed)
- **Commit dots can no longer paint over message text**: the graph gutter
  clips its contents and pins the node inside the visible area even on very
  wide graphs
- **First-lane avatars were clipped on their left edge**: the lane origin now
  leaves room for the full avatar circle
- **Relative times no longer wrap to two lines**: the time column fits the
  widest value ("11mo ago") on a single line
- **Website**: docs pages now emit their own meta description and a correct
  per-page canonical URL (previously every page canonicalized to the
  homepage); footer "Contributing" link no longer 404s; docs titles are
  sentence-cased

### Changed
- **Large diffs scroll smoothly** (huge SQL/data files): word-level diff
  degrades gracefully on very long line pairs instead of building an O(m×n)
  token table, syntax highlighting skips extremely long lines and caches
  per-line results, fewer offscreen rows are rendered, and diffs over 3000
  lines stay on the virtualized no-wrap path (the wrap toggle disables itself
  with an explanatory hint)
- **Website install section** reads the latest release version from GitHub at
  build time and the site redeploys automatically when a release is published
  — no more hardcoded version drifting stale

### Added
- **Marketing website** (`apps/website`, Astro 5): hero, features, screenshot
  gallery, performance, AI, install, and open-source sections with dark/light
  themes — deployed to GitHub Pages at `https://angkorgit.app/` (custom domain,
  root base path) with SEO meta, Open Graph, sitemap, and JSON-LD
  `SoftwareApplication` structured data
- **Docs on the website**: repo `docs/*.md` now render on-site at
  `https://angkorgit.app/docs/` (sidebar navigation, breadcrumbs, sitemap) —
  no more tab-switching to GitHub; the GitHub repo stays for source/releases
- **One-line terminal installs** on the website: copy-button quick-install
  commands per OS (dmg with `xattr -cr`, NSIS exe, AppImage)
- **Getting Started guide** (`docs/Getting-Started.md`): first-launch steps
  per platform, now linked from the website install section

### Fixed
- **OG image clipped at the right edge**: headline reduced to fit the 1200px
  canvas, and the `og:image` URL is cache-busted (`?v=3`) so messaging apps
  (Telegram/Slack) refetch the corrected preview

## [0.1.2] — 2026-08-05

### Added
- **Find in diff**: ⌘F over any diff (center panel and file history) — live
  match count, Enter/⇧Enter navigation with wraparound, case toggle,
  pixel-perfect highlights measured from the rendered text, and the view
  scrolls **both vertically and horizontally** to each match
- **12 popular editor themes**: VS Code Dark+/Light+, GitHub Dark/Light,
  One Dark Pro, Tokyo Night, Catppuccin Mocha/Latte, Dracula, Nord,
  Ayu Dark/Light — full surface + syntax palettes, picked from a swatch grid
  in Settings; the accent color works on every theme
- **Folder tree everywhere**: a persisted List/Tree toggle for the working
  copy *and* commit file lists — collapsible folders with counts, deep
  single-child chains compressed into one row
- **Stash previews**: click a stash in the sidebar to see its message,
  author, and full file diffs before applying
- **Commit graph keyboard navigation**: ↑/↓ walk commits, Home/End jump to
  newest/oldest, selection auto-scrolls
- **Copy from diffs**: right-click offers Copy (selected text) and Copy line
  in every diff — commit and file-history diffs included
- **Diffs feel like a read-only editor**: click a pane to place a blinking
  caret, then ⌘A selects just that side (old or new) and ⌘C copies its full
  text — every line, correctly formatted, straight from the diff data.
  "Select all" also sits in the right-click menu
- **The living graph**: author avatars are the commit nodes (merges stay
  dots), and a BRANCH/TAG rail docks one pill per branch beside the graph —
  laptop/cloud icons for local/origin presence, ✓ on the checked-out branch,
  lane-colored connectors, hover to expand long names. Double-click a pill
  to checkout; right-click for checkout/merge/rebase/pull/push/copy

### Changed
- Working copy reordered: **Changes on top, Staged at the bottom** next to
  the commit box — staging moves files toward the commit
- Duplicate diff-view toggles removed from the inspector header

## [0.1.1] — 2026-08-04

### Added
- **Repository tabs**: a GitKraken-style strip above the toolbar — one tab per
  open project, click to switch, ✕/middle-click to close, ＋ to open another;
  tabs persist across restarts
- **Submodules, first-class**: right-click a submodule → **Open as repository**
  (full graph, history — double-click works too), **Update** (init + checkout
  the recorded commit, now authenticated through the full credential chain so
  private hosts work), Copy path
- **Remote management**: right-click a remote → Fetch, **Edit remote…**
  (rename + URL), **Remove remote…** (confirmed; the server is untouched)
- **Status bar**: current branch, commits to push/pull, working-copy state,
  a zoom picker (50–200%), and the app version doubling as a
  check-for-updates button
- **Minimap scrubbing**: drag the diff overview rail to scroll, like a
  scrollbar thumb

### Fixed
- Opening file history while a diff preview was open showed nothing until the
  diff was closed — it now takes over the center area
- Sidebar remote entries no longer wrap the raw URL (name + tooltip instead)
- Zoom honors exact levels (50–200%) instead of clamping to 60–160% and
  rounding to the nearest 10%

## [0.1.0] — 2026-08-04

The first release. 🏛️

### Repository & history
- Open, clone (with progress), init, and search recent repositories; instant repo switcher
- Virtualized commit graph (100k-commit repositories stay smooth) with search,
  author and branch filters, ref/tag/HEAD decorations, and merge topology
- **WIP row** pinned above the graph whenever the working tree has changes
- Live filesystem watcher — external edits and terminal commits appear within ~½s

### Committing & review
- Stage/unstage files, **individual hunks, and individual lines** (right-click
  a line in any diff view mode); discard file/line/all with verified outcomes
  (submodule-aware explanations, pair-aware line restore)
- Auto-growing commit box with 50/72 summary counter; hidden when the tree is clean
- Full-width diff view with **minimap**, previous/next-change navigation,
  inline & side-by-side, word-level diff, whole-file mode, image diffs —
  virtualized for any file size, editor-grade smooth scrolling and panning
- **File history**: ⌘K → "File history…" (or right-click a file) — docked
  commit list showing who changed the file and when, one-click diff switching,
  side panels auto-collapse for a full-width review
- **Built-in file editor**: right-click → Edit file, ⌘S saves in place

### Branching & operations
- Branch **folder tree** with right-click context menu: checkout, merge, rebase,
  **pull/push per branch** (fast-forward without checkout), create branch here,
  rename, delete
- **Drag a branch onto another** to merge or rebase
- Cherry-pick, revert (conflict-safe, merge-aware), reset (soft/mixed/hard)
- **Undo/redo (⌘Z/⌘⇧Z)** for commits, checkouts, merges, rebases, cherry-picks,
  resets, reverts and branch operations — with repo-moved and dirty-tree guards

### Conflicts
- Visual resolver: checkbox per side (keep both!), conflict-to-conflict
  navigation, and a fully **editable result pane** with marker guards

### Accounts & identity
- Multi-provider **hosting accounts** (GitHub, GitLab.com, self-hosted GitLab,
  Bitbucket) — tokens in the OS keychain, matched to remotes by host
- **Identity profiles** (work/personal) applied per-repository — immune to other
  tools rewriting the global gitconfig

### Experience
- ⌘K command palette, built-in PTY terminal, resizable panels, collapsible sidebar
- Dark/light themes + **5 accent colors**; UI zoom (⌘±); Gravatar author avatars
- Product-grade Settings window (navigation rail, titled sections)
- AI assistant with pluggable providers (OpenAI, Anthropic, Gemini, Ollama,
  LM Studio): commit messages, diff/conflict explanations, PR descriptions, reviews

[Unreleased]: https://github.com/cheat2001/angkorgit/compare/v0.30.0...HEAD
[0.30.0]: https://github.com/cheat2001/angkorgit/compare/v0.29.0...v0.30.0
[0.29.0]: https://github.com/cheat2001/angkorgit/compare/v0.28.0...v0.29.0
[0.28.0]: https://github.com/cheat2001/angkorgit/compare/v0.27.0...v0.28.0
[0.27.0]: https://github.com/cheat2001/angkorgit/compare/v0.26.0...v0.27.0
[0.26.0]: https://github.com/cheat2001/angkorgit/compare/v0.25.0...v0.26.0
[0.25.0]: https://github.com/cheat2001/angkorgit/compare/v0.24.0...v0.25.0
[0.24.0]: https://github.com/cheat2001/angkorgit/compare/v0.23.0...v0.24.0
[0.23.0]: https://github.com/cheat2001/angkorgit/compare/v0.22.0...v0.23.0
[0.22.0]: https://github.com/cheat2001/angkorgit/compare/v0.21.1...v0.22.0
[0.21.1]: https://github.com/cheat2001/angkorgit/compare/v0.21.0...v0.21.1
[0.21.0]: https://github.com/cheat2001/angkorgit/compare/v0.20.0...v0.21.0
[0.20.0]: https://github.com/cheat2001/angkorgit/compare/v0.19.0...v0.20.0
[0.19.0]: https://github.com/cheat2001/angkorgit/compare/v0.18.0...v0.19.0
[0.18.0]: https://github.com/cheat2001/angkorgit/compare/v0.17.0...v0.18.0
[0.17.0]: https://github.com/cheat2001/angkorgit/compare/v0.16.0...v0.17.0
[0.16.0]: https://github.com/cheat2001/angkorgit/compare/v0.15.0...v0.16.0
[0.15.0]: https://github.com/cheat2001/angkorgit/compare/v0.14.0...v0.15.0
[0.14.0]: https://github.com/cheat2001/angkorgit/compare/v0.13.0...v0.14.0
[0.13.0]: https://github.com/cheat2001/angkorgit/compare/v0.12.0...v0.13.0
[0.12.0]: https://github.com/cheat2001/angkorgit/compare/v0.11.0...v0.12.0
[0.11.0]: https://github.com/cheat2001/angkorgit/compare/v0.10.0...v0.11.0
[0.10.0]: https://github.com/cheat2001/angkorgit/compare/v0.9.0...v0.10.0
[0.9.0]: https://github.com/cheat2001/angkorgit/compare/v0.8.0...v0.9.0
[0.8.0]: https://github.com/cheat2001/angkorgit/compare/v0.7.0...v0.8.0
[0.7.0]: https://github.com/cheat2001/angkorgit/compare/v0.6.6...v0.7.0
[0.6.6]: https://github.com/cheat2001/angkorgit/compare/v0.6.5...v0.6.6
[0.6.5]: https://github.com/cheat2001/angkorgit/compare/v0.6.4...v0.6.5
[0.6.4]: https://github.com/cheat2001/angkorgit/compare/v0.6.3...v0.6.4
[0.6.3]: https://github.com/cheat2001/angkorgit/compare/v0.6.2...v0.6.3
[0.6.2]: https://github.com/cheat2001/angkorgit/compare/v0.6.1...v0.6.2
[0.6.1]: https://github.com/cheat2001/angkorgit/compare/v0.6.0...v0.6.1
[0.6.0]: https://github.com/cheat2001/angkorgit/compare/v0.5.0...v0.6.0
[0.5.0]: https://github.com/cheat2001/angkorgit/compare/v0.4.0...v0.5.0
[0.4.0]: https://github.com/cheat2001/angkorgit/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/cheat2001/angkorgit/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/cheat2001/angkorgit/compare/v0.1.3...v0.2.0
[0.1.3]: https://github.com/cheat2001/angkorgit/compare/v0.1.2...v0.1.3
[0.1.2]: https://github.com/cheat2001/angkorgit/compare/v0.1.1...v0.1.2
[0.1.1]: https://github.com/cheat2001/angkorgit/compare/v0.1.0...v0.1.1
[0.1.0]: https://github.com/cheat2001/angkorgit/releases/tag/v0.1.0
