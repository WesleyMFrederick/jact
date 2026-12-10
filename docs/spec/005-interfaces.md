---
last_verified: 2026-11-19
verified_by: agent
---
# 005. Interfaces

**Status:** done

The command-line interface (CLI) is the public user surface of jact; validation plugins extend its rule checks. jact ships no HTTP API. Commands, flags, exit codes, printed output, and JSON shapes in this section are contracts: hooks, scripts, and agents depend on them. `src/cli.ts` registers every command; `jact <command> --help` prints its flags and usage examples.

Each command that takes `--scope <folder>` defaults to a smart scope. The order is in [Scope Resolution Order](006-behavior.md#Scope%20Resolution%20Order).

## `jact validate`

```
jact validate [paths...] [options]
```

`jact validate` checks the link syntax of Markdown notes and reports broken links and anchors. It checks Markdown links, reference definitions, wiki links, and citations. Plain text, inline code, and fenced code are never link targets. A word that contains `/` or `.`, a slash command, or a path in prose or code never produces an error.

Validation writes no files unless `--fix` is set. `--fix --dry-run` also writes nothing. `--fix` converts a prose `.md` path into a Markdown link only when exactly one existing file matches an exact note-relative or scope-relative candidate. It never guesses by basename or fuzzy match, and it keeps any `#anchor` or `:line` suffix. jact leaves unresolved, ambiguous, code, command, and non-Markdown text unchanged and does not report it. URLs, globs, template placeholders, and existing link syntax are never converted.

**Arguments:**

| Arg | Meaning |
|---|---|
| `paths...` | Zero or more Markdown file paths or glob patterns. Omit with `--changed` alone. With `--stdin`, exactly one path: the intended on-disk path, which jact does not read. |

**Options:**

| Flag | Default | Description |
|---|---|---|
| `--format <type>` | `cli` | `cli` or `json`; jact rejects any other value before validating; single-file mode only |
| `--lines <range>` | - | Check one line range, such as `150-160` or `157` |
| `--scope <folder>` | smart default | Bounds file resolution and `--fix` prose-path candidates |
| `--fix` | - | Single-file mode only: apply citation anchor and path fixes, and convert resolved prose `.md` paths into links |
| `--dry-run` | - | With `--fix`, print a diff and write nothing |
| `--no-backup` | backup on | With `--fix`, skip the timestamped `.bak` backup |
| `--verbose` | `false` | Full report with valid links and every duplicate-file candidate; in batch mode, expand collapsed error details |
| `--allow-gitignore` | `false` | Include `.gitignore`-excluded files in the scope scan |
| `--changed` | `false` | Add git working-tree-modified Markdown to the selection (batch mode) |
| `--json` | `false` | Batch mode: print one compact JSON object per file (JSON Lines, JSONL) |
| `--stdin` | - | Read Markdown from standard input; the one path argument is the intended path |

**Mode selection:** batch mode runs when there is more than one path, any path is a glob, or `--changed` or `--json` is set. Otherwise jact runs in single-file mode. Batch mode ignores `--format`.

**Usage errors (exit `2`):** `--stdin` with zero or several paths, or with any batch trigger; `--json` together with `--format json`; `--fix`, `--dry-run`, or `--no-backup` together with any batch trigger or with `--stdin`. The two JSON outputs have different shapes and cannot combine. On a usage error jact validates nothing and writes nothing.

**Document opt-out:** `<!-- jact-validate-disable -->` skips the whole document only when it is the first Markdown body block. At most one YAML frontmatter block may come before it. The directive must be an exact HTML comment node; a later, fenced, quoted, or near-match comment does not count. The opt-out applies to file, `--stdin`, batch, and `--fix` runs.

### Validation configuration and presets

`jact validate` reads `$XDG_CONFIG_HOME/jact/config.json`. If `XDG_CONFIG_HOME` is unset or empty, it reads `~/.config/jact/config.json`. The nearest `.jact/config.json` overrides that user configuration. The search starts in the checked file's folder and walks upward. Other ancestor project configurations are not merged. Batch mode resolves configuration separately for each file. `--stdin` uses the intended file path.

The configuration keys are:

| Key | Shape | Meaning |
|---|---|---|
| `preset` | string | Select the preset; the project value overrides the user value |
| `rules` | object of rule ID → `"off"` or `"error"` | Override preset defaults; project entries override matching user entries |
| `plugins` | array of strings | User config only; relative paths start at the user config folder, and package names resolve from that folder with ESM `import` conditions, so import-only `exports` maps work |

Only the user config may list `plugins`; a project config that lists them exits `2` before any plugin code runs because a downloaded repository could run code with your permissions.

The default preset is `commonmark`, which enables no additional rules. It does not change the parser's supported syntax or turn off ordinary link checks. The `obsidian` preset enables all built-in rules:

| Rule ID | Check |
|---|---|
| `obsidian/no-reference-note-link` | Reject local-file split-style links: `[text][label]`, `[label][]`, and `[label]` with a reference definition. The first definition of a label decides, as in CommonMark: a label whose first definition is a `scheme:` URL such as `https:` or `obsidian:` is skipped even when a later definition is a local file. Also skip footnotes, same-file `#anchor` definitions, and unused definitions. |
| `obsidian/anchor-dropped-chars` | Enable [Anchors with characters Obsidian drops](006-behavior.md#Anchors%20with%20characters%20Obsidian%20drops). This check no longer runs with no configuration. |
| `obsidian/no-vault-escape-link` | Only in a vault: the nearest folder above the file's real path that contains `.obsidian`. With no vault, the rule does nothing. Inside a vault, a Markdown link is an error when its target is an absolute path, a `file:` URL, contains `.paseo/worktrees/`, or is a relative path that leaves the vault root. Relative paths are resolved from the note's real folder as text, without following symlinks, so a link to a symlink inside the vault passes even when the symlink points outside. Skip web URLs, `#anchor`-only links, wikilinks, and footnotes. The one-line message names a paste-ready fix: [`jact vault-link`](#%60jact%20vault-link%20%3Cnote%3E%20target%20%60) with this note and the target as written, plus a hint to use `--all` for every such link in the note. |
| `obsidian/no-unindexed-link` | Only in a vault, as for `obsidian/no-vault-escape-link`. A Markdown link whose target stays inside the vault is an error when Obsidian will not open it at that path: a path segment starts with a dot, or the path goes through a symlink whose real file Obsidian already shows at another vault path (in the vault itself, or under a vault folder symlink whose target is disjoint from the vault). jact resolves such links, but Obsidian skips them. For the symlink case, the message names the vault path Obsidian shows and the same paste-ready [`jact vault-link`](#%60jact%20vault-link%20%3Cnote%3E%20target%20%60) fix. |
| `obsidian/no-unstable-symlink-link` | Only in a vault, as for `obsidian/no-vault-escape-link`. A Markdown link whose target stays inside the vault is an error when its path goes through an unstable symlink: a file or folder symlink whose real target lies in a `.paseo/worktrees/` checkout, or a folder symlink with a folder named `sources` on its vault path (that folder holds only the per-file symlinks `jact vault-link` makes for one note). Obsidian opens such a link, but it breaks without warning when the worktree or the symlink is removed. The message names the symlink, the reason, and the same paste-ready [`jact vault-link`](#%60jact%20vault-link%20%3Cnote%3E%20target%20%60) fix. |

Setting a rule to `"error"` enables it regardless of preset; `"off"` disables it. For example, a project can keep the Obsidian preset but opt out of one check:

```json
{
  "preset": "obsidian",
  "rules": { "obsidian/no-reference-note-link": "off" }
}
```

Plugins are imported as modules and must default-export `{ rules: [{ id, preset, check }], presets?: string[] }`. Each rule has a unique namespaced ID, a preset name, and a synchronous `check(context)` returning findings. The context supplies the file path, parsed document, and validated links. Rules declare their presets; optional `presets` declares additional names. The same resolved plugin registers once. Plugins execute code in the jact process. Load only trusted modules. The TypeScript contract is `src/types/validationRuleTypes.ts`.

**Configuration errors (exit `2`):** malformed JSON, unknown keys or invalid value shapes, unknown presets or rule IDs, missing or unloadable plugins, invalid default exports, and duplicate rule IDs print `ERROR: <message>` on stderr naming the configuration file or plugin. Control characters in the message print as visible `\uXXXX` escapes. Configuration for every selected file is resolved before validation begins: jact validates nothing and writes nothing on these errors, including in batch and `--fix` modes.

Rule errors count in `summary.errors` and fail validation with exit `1`. `--lines` filters rule findings as well as links. Rule edits follow [Fix Workflow (`--fix`)](006-behavior.md#Fix%20Workflow%20%28%60--fix%60%29).


### Output — single-file, human (default, minimal)

Single-file output is one status line, or error and warning blocks with a final count.

```
OK: <N> citations valid
```
or, when the document opts out:
```
SKIPPED: validation disabled by document directive
```
or, with errors or warnings:
```
ERRORS (n)
...
WARNINGS (n)
...
FAILED: X errors, Y warnings
```

`--format json` prints the full validation result: a `summary` object (`total`, `valid`, `warnings`, `errors`), a `links` list, and a top-level `findings` array. Each finding contains `ruleId`, one-based `line`, zero-based `column`, `message`, and optional `source` and `edits`; an edit contains source offsets `start`, exclusive `end`, and `replacement`. Link errors owned by a rule carry `validation.ruleId`. The shared result fields are in [ValidationResult](004-domain-model.md#ValidationResult). A missing file prints `{"error", "file", "success": false}` and exits `2`. Human error lines append `[rule-id]` when owned by a rule.

A duplicate-filename error shows at most five ranked, scope-relative candidates, then the omitted count and a hint to use `--verbose` or a narrower `--scope`. `--verbose` shows every candidate. The JSON suggestion string uses the same limit.

### Output — batch, human (default)

With five or fewer errors in total, batch output shows one status line per file, every error, and a file-count summary.

```
SKIPPED: /abs/examples/example.md (validation disabled by document directive)
✅ /abs/concepts/bar.md
❌ /abs/concepts/foo.md
   Line 94: File not found: concepts/attention-mechanism
---
3 files · 1 passed · 1 failed · 1 skipped
```

With more than five errors, default output collapses. It lists each failing file with its error count, keeps the summary, and explains the five-error display limit. It then prints commands to check one file, filter lines, preview and apply fixes, expand with `--verbose`, and open help.

```
❌ /abs/concepts/foo.md (8 errors)
❌ /abs/concepts/baz.md (2 errors)
---
3 files · 1 passed · 2 failed · 0 skipped

10 error details hidden because they exceed the default 5-error display limit.
To Drill Into a File: run `jact validate "{{path-to-file}}"`
...
```

`--verbose` turns off the collapse. The collapse changes display only: a batch with one or more failed files exits `1`.

### Output — batch, `--json` (JSONL)

`--json` prints one complete JSON object per file, one per line, with no summary line and no collapse.

```json
{"path":"/abs/examples/example.md","ok":true,"errors":[],"skipped":true}
{"path":"/abs/concepts/foo.md","ok":false,"errors":[{"line":94,"message":"File not found: concepts/attention-mechanism"}]}
{"path":"/abs/concepts/bar.md","ok":true,"errors":[]}
```

- `path` — the selected file
- `ok` — `true` when the file has zero errors; warnings never fail a file
- `errors` — one `{line, message}` per link error or rule finding; `line` is `null` for a file-level error. Rule-owned messages end with `[rule-id]`.
- `skipped` — present and `true` only for an opted-out file, which does not count as passed

---

## `jact rename <source...> <destination>`

```
jact rename <source...> <destination> [options]
```

`jact rename` previews or applies one guarded batch move and rewrites every affected reference. A source is an existing file of any type, a quoted glob, or a directory. An existing source path is literal, even when its name contains brackets. Only a source that does not exist expands as a glob, and only to regular files that pass ignore rules.

One request is one plan. jact rewrites, relative to final locations:

- parsed links and plain paths in in-scope Markdown notes that point at a moved file
- outgoing references in moved Markdown notes
- references between moved notes

jact never parses or rewrites the content of a moved non-Markdown file. A rewrite that leaves the reference text unchanged is not counted.

**Quoted records.** Links, plain paths, and embeds inside parsed blockquotes (including nested quotes and lazy continuation lines) neither block a rename nor get rewritten, even when their old targets no longer exist. Their text stays byte-identical. Human output lists each as `skipped (quoted)` with its note, line, and original reference text; JSON returns a `skipped` array with `path`, `line`, `raw`, and `status: "skipped (quoted)"`. This exception applies only to rename, not validation or citation fixing.

Reference-style links are classified at each use, not at the shared definition. Quoted definitions stay byte-identical. A definition used by a quote also stays unchanged; affected ordinary link and image uses are expanded to inline form with their destination and title preserved. Broken ordinary uses still stop a move, even when their definition is quoted.

Plain references resolve against the disk before the move, by exact path only. Rename accepts existing files and directories, with or without a trailing slash, and preserves the directory target when a note or directory moves. Rewrites keep trailing slashes, `#anchor` and `:line` suffixes, quotes, backticks, code formatting, and command syntax such as `/goal plan:`. Rename changes path text; it never turns a plain reference into a Markdown link. An already-broken reference that the move does not affect stays unchanged.

Directory paths beginning with `./` or `../` resolve relative to the note. Other relative directory paths try the note folder and scope root. File paths retain both candidate bases; missing or ambiguous affected file references still stop the plan.

If a rewritten directory path becomes a single name, `.` or `..`, rename adds a trailing `/` so it remains recognizable as a path.

Destination rules follow `mv`:

- One file source: `<destination>` is a file path, a directory (existing, or ending in `/`), or a bare filename that keeps the source directory.
- One directory source: the tree moves to `<destination>/<dirname>` when `<destination>` is an existing directory, otherwise to `<destination>`. Every file moves, and relative paths inside the tree stay the same.
- Several sources, or any glob: `<destination>` is a directory, and each source lands at `<destination>/<basename>`.

The preview lists missing destination directories; `--fix` creates them.

| Flag | Default | Description |
|---|---|---|
| `--scope <folder>` | smart default | Bounds sources, destinations, and the physical location of each note that gets a reference edit |
| `--fix` | `false` | Apply moves and reference edits; without it, jact only previews |
| `--json` | `false` | Print the structured result for the whole batch |
| `--allow-gitignore` | `false` | Include ignored Markdown notes when jact searches for references |

jact refuses the plan with exit `1` and writes nothing when:

- a source or destination argument is missing
- a source does not exist, is outside scope, or is neither a file nor a directory
- a source directory contains a symlink at any depth; preview and `--fix` both report its path
- a glob matches no eligible files
- a destination exists, leaves scope, equals its source, or two sources map to one destination
- a directory would move into itself, a source sits inside a directory source, or a destination sits inside a moved directory
- a moved note has an outgoing link or selected plain path with no single resolved target
- a note that needs a reference edit resolves physically outside scope, including through a symlink
- a move would break an image embed

Reference search follows directory symlinks only when their real target stays inside scope; external directory shortcuts are skipped, and each real directory is scanned once. Special entries such as sockets, devices, and named pipes are not indexed. Regular-file shortcuts remain discoverable. An outside note reached through a file shortcut that needs an edit refuses the whole plan before any write. Its error, on standard error in both human and `--json` modes, tells the agent to ask the user whether to widen scope, to preview first, and to apply only after the preview succeeds.

**Non-Markdown files and embeds.** Any file can move, alone, in a batch, or inside a directory. Parsed links such as `[text](file.pdf)` or `[[dir/file.png]]` and plain paths are rewritten when their target moves; non-Markdown references keep their formatting. Image embeds (`![alt](path)`, `![[dir/file]]`) are outside the jact link model, so rename cannot rewrite them and `jact validate` cannot check them. Rename refuses a plan that would break an embed and lists each `file:line`. These embeds do not block a move:

- a reference-style image such as `![picture][pic]`; jact rewrites its `[pic]: notes/p.png` definition
- an embed inside a moved directory that points into the same tree
- a bare-name `![[file.png]]`, which Obsidian resolves by name

**Apply and recovery.** On `--fix`, jact backs up every edited file and every moved source file, then writes edits, creates directories, and moves files. It then re-checks each rewritten relationship at its final location against the planned target. On failure, jact attempts to undo every move, remove every created directory, and restore every edited file, and exits `2`. Recovery is best-effort: jact continues past recovery errors, keeps non-empty created directories, and reports errors and kept backup paths. A backup inside a moved directory moves with it, and the reported path is its final location.

**JSON result.** `--json` prints one object per request:

- `scope`, `applied`
- `moves` — `kind` (`file` or `directory`), `source`, `destination`, and `movedFiles` for directories
- `directories` — missing directories, outermost first
- `links` — total rewritten references
- `files` — `path` at its final location and its `links` count
- `backups` — backup file paths
- `source`, `destination` — only for a single file source without a glob

Human output for a single file prints `Source:` and `Destination:` lines; a batch prints a `Moves:` list.

**Exit codes:** `0` preview or apply succeeded; `1` invalid or unsafe plan, no writes; `2` file-system, parse, commit, or recovery failure.

---

## `jact vault-link <note> [target]`

```
jact vault-link <note> [target] [--all] [--dry-run]
```

`jact vault-link` fixes links that `obsidian/no-vault-escape-link`, `obsidian/no-unindexed-link`, and `obsidian/no-unstable-symlink-link` report. For a link that leaves the vault, it creates a symlink inside the vault, beside the note, that points at the file in the repository's main checkout. For a link that goes through a symlink Obsidian skips, it uses the vault path Obsidian already shows. For a link through an unstable symlink, it links the real file as it would link an escaping target, so a worktree file maps to the main checkout. It gives the relative link to write. It uses the same checks as the rules.

| Argument or flag | Default | Description |
|---|---|---|
| `<note>` | - | Markdown note inside an Obsidian vault |
| `[target]` | - | One escaping target exactly as written in the note, optionally with `#anchor`. Relative targets resolve from the note's real folder |
| `--all` | `false` | Fix every escaping Markdown link in the note in place, including reference definitions; footnote definitions are skipped |
| `--dry-run` | `false` | Print the same plan, but create no folders or symlinks and write no files |

Exactly one of `[target]` or `--all` is required.

**Main checkout.** jact resolves an existing target to its real location, then finds the git repository that holds it and takes its main checkout from the first entry of `git worktree list --porcelain -z`. Git variables that point git at another repository (`GIT_DIR`, `GIT_WORK_TREE`, `GIT_COMMON_DIR`, `GIT_INDEX_FILE`, `GIT_PREFIX`), as a git hook sets them, are dropped first. A file in a linked worktree maps to the same repository-relative path in the main checkout, including when the written target is a symlink outside the repository that points into the worktree. jact refuses a link when the target or the main-checkout file is not a regular file (`<path> is not a file`), when the main checkout lacks that file (the message names the missing path), when the repository is bare (`bare repository: no main checkout`), when a `.paseo/worktrees/` target's repository cannot be found, or when the main-checkout file's real path lies in a linked worktree or a `.paseo/worktrees` path. A file outside any repository links as itself if it exists.

**Target text.** Targets are read as the escape rule reads them: the `#anchor` is set aside, Markdown backslash escapes are removed, and percent-encoding is decoded before the target is classified. An encoded `file%3A` scheme is recognized without decoding the rest of its URL first, so `%23` and `%3F` remain filename characters instead of becoming a fragment or query.

**Symlink.** The symlink is `<note folder>/sources/<repo name>/<repository-relative path>`, where the repo name is the main checkout's folder name; a file outside git uses `<note folder>/sources/<file name>`. Missing folders are created as real folders. An existing folder on that path that is a symlink or not a folder is refused, so the symlink always stays inside the vault. The symlink holds the absolute main-checkout path. A symlink already pointing at that path is reused; any other file, folder, or symlink at that path is refused and never overwritten. Links to one file share one symlink. When the note's disk ignores letter case, two symlink paths that differ only by case are the same path, and the second link is refused in `--dry-run` and in the real run alike.

**Already in the vault.** Before making a symlink, jact checks whether Obsidian already shows the real file: either the file lies inside the vault, or it lies under a vault folder symlink whose target is outside the vault. Obsidian skips a symlink whose target overlaps another symlink's target, so a new file symlink there would never open. In that case the link points at the existing vault path and no symlink is created. jact checks the target's real location first, then the mapped main-checkout file. It finds folder symlinks once per command, including folder symlinks nested inside a followed folder symlink, and skips folders whose names start with a dot. It never reuses an unstable folder symlink (see `obsidian/no-unstable-symlink-link`); when only such a folder symlink shows the mapped file, jact refuses the link and names the folder symlink to remove.

**Dot names.** Obsidian does not index a file or folder whose name starts with a dot. jact refuses a link when the new symlink, or the vault path it would reuse, sits under such a name, and the message names it.

**Link to write.** The path from the note's folder to the symlink (or to the reused vault path), with `/` separators and `%`, `(`, `)`, `#`, `?`, `\`, `<`, `>`, whitespace, and control characters percent-encoded (UTF-8 bytes) in each segment, followed by the original `#anchor`.

**Output.** With a target, jact prints `created|reused|would create|would reuse symlink <symlink> -> <main-checkout file>`, or `already in vault: <vault path>`, then the link to write as the last line; the note is not edited. A target inside the vault that does not exist is refused with `<path> does not exist`. With `--all`, jact rewrites each destination Obsidian cannot open in place, keeping link text, title, and anchor, and prints `line <n>: <old target> -> <new target>` or `line <n>: refused: <reason>` per link, then `vault-link: <r> links rewritten, <c> symlinks created, <u> reused, <v> already in vault, <f> refused`. Refused links stay unchanged, and only rewritten links count toward symlinks created or reused. An applied rewrite prints `Recovery file: <path>` before the per-link output; no-op and dry runs create no recovery file.

### Writing the note

`--all` plans every rewrite before changing anything. It checks that the note can be written and still holds the planning text, creates only the symlinks the rewritten links need, and stages the rewritten text beside the note. If a final text check detects a change before displacement, it leaves the note untouched, removes the symlinks this run created, and prints `ERROR: <note> changed while vault-link ran; nothing was written. Run vault-link again`. If the note cannot be written, no symlink is created.

The writer moves the **actual note**, not a copy of the planning text, into a uniquely created `.<note filename>.recovery-<random suffix>/` directory beside its resolved real path. The recovery file keeps the note's filename. It then checks that displaced file against the planning text and installs the staged rewrite with an exclusive hard link, which fails if an editor has recreated the note path. A detected change refuses the rewrite, removes newly created symlinks, and reports the recovery path. Restoration on refusal or an installation error also uses an exclusive hard link: it restores the old pathname only if absent, never over an editor's new note. An error after displacement reports the retained recovery path and any restoration failure.

Recovery is retained **after success as well as failure**. A writer holding an earlier open file descriptor can still save into that displaced inode; inspect both files before deleting the recovery directory manually. A symlinked note remains a symlink; its resolved target is the file displaced. Staging cleanup is best effort and never removes recovery after displacement.

This is recoverable replacement, **not** compare-and-swap or an atomic edit sequence. The note path is briefly absent. It requires same-filesystem hard-link support and does not promise crash durability or protection against another process deleting recovery. A save detected before displacement or in the missing-path interval refuses the rewrite; a later save through an old descriptor remains recoverable, but does not change a successful exit status.

**Exit codes:** `0` every requested link fixed (or planned, with `--dry-run`); `1` Obsidian can already open the target, a single in-vault target does not exist, a link or symlink was refused (including a symlink that cannot be created), or the note changed during the run; `2` usage error, missing note, a note outside any Obsidian vault, or a note that cannot be read or written.

---

## `jact outline <file> [level]`

```
jact outline <file> [level] [options]
```

`jact outline` prints a quoted tree of the parsed headings in one file. The optional `level` is `H1` through `H6`, defaults to `H2`, and is an inclusive ceiling: `H3` shows H1 through H3. Exact-level and source-line rules follow [ADR-0006 — Exact heading-level filtering and source lines](../adrs/adr-0006-exact-heading-level-and-source-lines.md#ADR-0006%20—%20Exact%20heading-level%20filtering%20and%20source%20lines).

| Flag | Default | Description |
|---|---|---|
| `--exact-heading-level <level>` | - | Show only one level (`H1` through `H6`); `level` keeps its meaning |
| `-n, --line-number` | `false` | Prefix each heading with its one-based source line |
| `--expand <headings>` | - | Fully expand comma-separated heading branches |
| `--within <parent>` | - | Limit the outline and heading lookup to one parent branch |
| `--cache-reset` | `false` | Show next-step reminders again for this session and file |
| `--scope <folder>` | smart default | Folder for filename matches |

Exact-level output hides every other level and does not mark filtered children as collapsed. Line numbers sit in a right-aligned six-character field followed by two spaces. A visible heading with no parser source position fails the command.

After the tree, jact prints next-step commands: expand collapsed branches, filter one level with line numbers, extract a section, and open `jact outline -h`. With a session ID, jact shows them once per session, file, and file content. The reminder set has a revision, so new guidance shows once after an upgrade.

**Exit codes:** `0` outline printed, including a file with no headings; `1` heading selector missing, ambiguous, or unsupported; `2` file lookup, scope, permission, parse, or source-position error.

---

## `jact ast <file>`

```
jact ast <file> [--scope <folder>]
```

`jact ast` prints the parser output for one file as JSON, for debugging. The top-level keys are `filePath`, `content`, `ast`, `links`, `linkReferences`, `embeds`, `headings`, `anchors`, and `validationDisabled`. The fields are in [ParserOutput](004-domain-model.md#ParserOutput). Errors exit `2`.

---

## `jact extract links <source-file>`

```
jact extract links <source-file> [options]
```

`jact extract links` checks every link in the source note, then prints the linked content as deduplicated JSON.

| Flag | Default | Description |
|---|---|---|
| `--scope <folder>` | smart default | Folder for filename matches |
| `--allow-read <dir>` | - | Also let links read files in `<dir>`; repeatable. See [Extraction Read Boundary](006-behavior.md#Extraction%20Read%20Boundary) |
| `--format <type>` | `json` | Reserved; output is always JSON |
| `--full-files` | - | Also extract full-file links (default: sections and blocks only) |
| `--session <id>` | - | Skip extraction when this session already extracted the file |
| `-v, --verbose` | `false` | Add `outgoingLinksReport` and `stats` to the output |

Default output holds only `extractedContentBlocks`. The fields are in [Extraction Types (`src/types/extraction-types.ts`)](004-domain-model.md#Extraction%20Types%20%28%60src/types/extraction-types.ts%60%29).

**Exit codes:** `0` at least one link extracted, or a `--session` cache hit; `1` no eligible links, or every extraction failed; `2` system error, such as a missing source file.

---

## `jact extract header <target-file> <header-name>`

```
jact extract header <target-file> <header-name> [options]
```

`jact extract header` prints one section of a file. The default `markdown` output prefixes each line in `cat -n` format: a right-aligned six-character source line, then a tab. `--format json` prints raw content in the extraction JSON shape.

| Flag | Default | Description |
|---|---|---|
| `--scope <folder>` | smart default | Folder for filename matches |
| `--allow-read <dir>` | - | As in [`jact extract links <source-file>`](#`jact extract links <source-file>`); without it, jact does not read linked targets outside scope |
| `--within <parent>` | - | Resolve the header only among descendants of one unique parent |
| `--extract-linked-content [depth]` | off; depth `1` | Also extract linked content to `depth` (whole number ≥ 1), plus backlinks to the header in scope |
| `--max-chars <n>` | `28000` | With `--extract-linked-content`: above this size, print a content map |
| `-v, --verbose` | `false` | Add `outgoingLinksReport` and `stats` |
| `--format <type>` | `markdown` | `markdown` or `json` |

With `--extract-linked-content`, the markdown output labels each block `Source: file:start-end`, and each linked block `Via: file:line` (the link that pulled it in). Next-step hints and the `--max-chars` content map work as in [`jact extract file <target-file>`](#`jact extract file <target-file>`). The header content map also lists backlinks and failures.

**Exit codes:** `0` header extracted and all linked content resolved; `1` header not found, or some linked content failed; `2` system error, such as a missing file, or a usage error: with `--extract-linked-content`, a target outside the resolved scope (the message names the `--scope` to retry with).

---

## `jact extract file <target-file>`

```
jact extract file <target-file> [options]
```

`jact extract file` prints a whole file. The default `markdown` output prefixes each line in `cat -n` format with its one-based source line. `--format json` prints raw content in the extraction JSON shape.

| Flag | Default | Description |
|---|---|---|
| `--scope <folder>` | smart default | Folder for filename matches |
| `--allow-read <dir>` | - | Also let links read files in `<dir>`; repeatable. See [Extraction Read Boundary](006-behavior.md#Extraction%20Read%20Boundary) |
| `--extract-linked-content [depth]` | off; depth `1` | Also extract linked content, following linked files to `depth` (whole number ≥ 1) |
| `--max-chars <n>` | `28000` | With `--extract-linked-content`: above this size, print a content map |
| `-v, --verbose` | `false` | Add `outgoingLinksReport` and `stats` |
| `--format <type>` | `markdown` | `markdown` or `json` |

**Linked content.** A section or block link extracts that section or block. A full-file link to a `.md` file extracts the file and, while depth remains, follows its links. jact follows each file once, so link cycles end. A link marked `%%stop-extract-link%%` is neither extracted nor followed. jact does not read or follow targets outside scope unless `--allow-read` permits them.

**Failures.** When a linked target cannot be extracted (file not found, anchor not found, or file not readable), jact still extracts the other links. It lists each failure as `file:line — reason` under `## Failures`, or under `Failures:` on standard error for `json`, and exits `1`. A stop-marker link is a skip, not a failure.

**Next-step hints.** After the content, jact prints `jact outline`-style hints: on standard output for `markdown`, on standard error for `json`, so standard output stays parseable. A `[+] … To Go Deeper` hint with the next depth appears only when the depth limit left out links that would add content.

**Content map.** When `--extract-linked-content` markdown output would exceed `--max-chars`, jact prints a content map instead. Each row is one block with its `Source`, `Via`, character count, and a command that loads only that block. A `To Print Everything Anyway` hint gives the `--max-chars` value that prints everything. The default fits a default Claude Code Bash result, which shows 30,000 characters inline. jact never replaces `json` output with a map.

**Exit codes:** `0` file extracted, with no linked failures; `1` target file not found or invalid, or a linked target failed; `2` system error, such as a permission or parse error.

---

## `jact:base-paths` (npm script, not a jact subcommand)

`npm run jact:base-paths <file>` prints the unique absolute target paths of every link in `<file>`. It runs `jact extract links <file> --verbose` and reads the `outgoingLinksReport` with `jq`. There is no `jact base-paths` command.

---

## Environment Variables

`jact outline` reads a session ID from the environment to show next-step reminders once per session.

| Variable | Effect |
|---|---|
| `JACT_SESSION_ID` | Session ID for outline reminders; wins over `CLAUDE_SESSION_ID` |
| `CLAUDE_SESSION_ID` | Session ID for outline reminders when `JACT_SESSION_ID` is not set |

Without either variable, `jact outline` shows its reminders on every run.

---

## Terminal Output Safety

Commands that jact prints for you to run are safe to paste into Bash or Zsh. Retry commands, next-step hints, and content-map load commands put each document-derived argument in single quotes. A plain token such as `Guide` or `docs/a.md` stays bare. A control character goes in an octal `$'\ooo'` escape. If a positional argument starts with `-`, the options come first and `--` ends option parsing.

Human-readable messages do not print raw control characters from documents or paths. jact shows each one as a visible `\uXXXX` escape. This stops document text from sending terminal escape sequences (ANSI codes) or fake extra lines. JSON and JSONL output is not changed. Extracted Markdown content is printed as it is in the source file.

---

## Exit Codes

Every command uses three exit codes, and hooks depend on them.

| Code | When |
|---|---|
| `0` | Success: links valid, files passed, extraction produced content, outline printed, or rename succeeded; `--changed` with no changes |
| `1` | Content failure: errors found, no eligible links, header or target file not found by extraction, outline selector unresolved, or rename plan refused |
| `2` | System or usage error: missing file, permission denied, parse error, missing source position, bad flag combination, an unknown command or option, a missing required argument, a value outside its choices, an invalid argument value, a glob that matched nothing when nothing else was selected, or not a git repository |

The three-code contract is recorded in D4 of [ADR-0005](../adrs/003-adrs.md#ADR-0005%20—%20Batch%20validate%20globs,%20%60--changed%60,%20%60--json%60).

Command-specific exceptions:

- In batch mode, a file that jact cannot read stops the whole batch with exit `2` and no report.

Single-file `validate` writes its full report to a piped standard output before it exits, including reports larger than 64 KB.

---

## Version History

| Version | Date | Changes |
|---------|------|---------|
| 1.0.0-draft | 2026-10-15 | Command-line rejections and an extraction target outside the linked-content scope exit `2`; help and version keep `0`, and missing rename paths keep refused-plan exit `1`. Reject invalid `validate --format` values before validation; align help with command usage and all AST fields |
| 1.0.0-draft | 2026-10-14 | `vault-link --all` retains and reports the actual displaced note, exclusively installs without overwriting a recreated note, and attempts non-overwriting restoration on failure; documents persistent recovery, manual cleanup, late descriptor saves and the brief missing-note interval instead of an unchanged-note overwrite guarantee |
| 1.0.0-draft | 2026-10-11 | `jact vault-link --all` plans first, writes the note only if it is unchanged (else exit `1`, nothing written), and creates symlinks only for rewritten links; refuses targets that are not files and bare repositories; reads the worktree list NUL-separated and ignores repository-redirecting git variables; percent-encodes whitespace, control characters, `\`, `<`, `>`; detects case-only symlink collisions; names a missing in-vault target; finds folder symlinks nested in followed folder symlinks |
| 1.0.0-draft | 2026-10-11 | Added `obsidian/no-unstable-symlink-link` for links through file or folder symlinks into `.paseo/worktrees/` or folder symlinks inside a `sources` folder; `jact vault-link` no longer reuses such folder symlinks, relinks links through such symlinks, and refuses when only such a folder symlink shows the file |
| 1.0.0-draft | 2026-10-10 | Added `obsidian/no-unindexed-link` for in-vault links through symlinks or dot folders Obsidian skips; `jact vault-link` rewrites those links to the vault path Obsidian shows |
| 1.0.0-draft | 2026-10-10 | `jact vault-link` links to a vault path Obsidian already shows instead of making a symlink Obsidian would skip, and refuses symlinks under dot-named folders |
| 1.0.0-draft | 2026-10-09 | Added `jact vault-link`; the `obsidian/no-vault-escape-link` message now names the exact `jact vault-link` fix command |
| 1.0.0-draft | 2026-10-09 | Package plugins resolve with ESM import conditions; configuration errors escape control characters; `obsidian/no-reference-note-link` follows first-definition precedence |
| 1.0.0-draft | 2026-10-09 | Moved project configuration to `.jact/config.json`. Restricted plugins to user configuration. Project plugin lists cause exit `2` before plugin code runs. |
| 1.0.0-draft | 2026-10-09 | Added renderer presets, user/project configuration, per-rule overrides, plugin contract, findings output, and exit-2 configuration failures; Obsidian dropped-character checking is no longer enabled by default |
| 1.0.0-draft | 2026-10-07 | Aligned to code; removed internal code names to reduce drift. Added missing `extract header --within` and `-v` flags, the batch-mode flags that jact ignores, single-file JSON keys, rename exit `1` for missing arguments, `extract file` exit `1` for a missing target, outline session variables, and the `--fix` and batch-read exit exceptions |
| 1.0.0-draft | 2026-10-07 | `validate --fix` follows the three-code contract: exit `1` when errors remain after fixing or during `--dry-run`, `2` on a system error. `--fix`, `--dry-run`, and `--no-backup` with batch selection or `--stdin` are usage errors (exit `2`) instead of being ignored |
| 1.0.0-draft | 2026-10-07 | `validate` checks link syntax only; plain text and code paths no longer produce errors (issue #110). `--fix` converts only resolved prose `.md` paths and no longer reports unresolved plain text |
| 1.0.0-draft | 2026-10-06 | Rename refuses the whole plan before writes when a note selected for reference edits resolves physically outside scope; internal shortcuts and unaffected external notes remain allowed |
| 1.0.0-draft | 2026-10-06 | Approved plain-path validation and prose Markdown conversion contract; arbitrary-file rename/move with plain-path rewrites, exact resolution, suffix/command preservation, and post-transaction verification |
| 1.0.0-draft | 2026-09-30 | Printed commands use single-quote shell quoting instead of JSON strings, so document text cannot run shell commands when pasted; human-readable messages escape control characters |
| 1.0.0-draft | 2026-09-25 | Added `validate --fix --no-backup`; `--fix` no longer counts or reports fixes that leave a citation unchanged |
| 1.0.0-draft | 2026-09-25 | Single-file `validate` writes its complete report to a piped stdout; before, output stopped at 64KB |
| 1.0.0-draft | 2026-09-25 | `extract file --extract-linked-content` lists links it could not extract under `## Failures` and exits `1`, instead of skipping them without a message |
| 1.0.0-draft | 2026-09-25 | Added `--extract-linked-content [depth]` to `extract file` and `extract header` (replaces `extract header --linked-context`) with depth-limited link following, `Source:`/`Via:` labels, and next-step hints; linked section and block content now carries source start lines; both commands print a content map above `--max-chars` |
| 1.0.0-draft | 2026-08-13 | Made numbered markdown the default output for `extract header` and `extract file`; explicit JSON remains raw |
| 1.0.0-draft | 2026-08-02 | Added five-error batch disclosure threshold, failing-file error counts, drill/filter/fix guidance, and verbose expansion without changing exit codes |
| 1.0.0-draft | 2026-08-02 | Added bounded duplicate-path diagnostics, verbose expansion, and explicit document-skip output |
| 1.0.0-draft | 2026-07-31 | Added contextual outline next-step guidance for exact-level filtering, source lines, extraction, expansion, and help discovery |
| 1.0.0-draft | 2026-07-31 | Added parser-derived outline interface, exact heading-level filtering, and source-line prefixes |
| 1.0.0-draft | 2026-07-01 | Initial interfaces doc |
