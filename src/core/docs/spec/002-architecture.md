---
last_verified: 2026-11-19
verified_by: agent
---
# 002. Architecture

**Status:** done

This section maps the `src/core` components, the one job each owns, and the boundaries between them. The repository architecture describes the parser, checker, and extractor internals; this section links there and adds module ownership.

## System Overview

Core is a set of components that callers outside core build and connect. Reads flow from the parser to the checker to the extractor. Only the citation fixer, the rename planner, and the vault link fixer write user files.

```
caller (src/jact-cli.ts, src/validate/, src/cli.ts)
  │
  ├─ scope ──► scope helpers ──► file index (injected, outside core)
  │
  ├─ read ───► parser ──► parsed-document cache (outside core) ──► checker
  │                                                                  │
  │                    linked-context query ◄── extractor ◄──────────┘
  │                    (backlink filter)        (read boundary)
  │
  └─ write ──► citation fixer ──► plain path scanner
               rename planner ──► plain path scanner, fresh parser for verification
               vault link fixer ──► note recovery primitives (src/cli.ts calls it directly)
```

---

## Components

Each component owns one job and states the guarantees callers rely on.

### `MarkdownParser/` — parser

The parser turns Markdown text into one parser output: links, headings, anchors, and embeds. Internals and the extension registry: [MarkdownParser (`src/core/MarkdownParser/`)](../../../../docs/spec/002-architecture.md#MarkdownParser%20%28%60src/core/MarkdownParser/%60%29).

- **One tree per parse.** Links, headings, anchors, and embeds come from one syntax tree.
- **Size limit.** The parser refuses text over a fixed byte limit; limits: [Input Size Limits](../../../../docs/spec/006-behavior.md#Input%20Size%20Limits).
- **Disable flag is parsed.** The parser reads the validation opt-out from the syntax tree, not from a text search.

Boundary: the parser knows nothing of the parsed-document facade or validation results. It reads files through an injected file-system object.

### `CitationValidator/` — checker

The checker gives each parsed link a status, an error, and a suggestion. Internals: [CitationValidator (`src/core/CitationValidator/`)](../../../../docs/spec/002-architecture.md#CitationValidator%20%28%60src/core/CitationValidator/%60%29).

- **New objects.** The checker returns a new enriched link and leaves the parser's link unchanged.
- **One resolver.** Backlink discovery resolves each candidate link through the checker, not through its own path logic.
- **Parsed links only.** The checker reads the links of a parsed document; it never scans plain text.

Boundary: the checker reads target content only through the injected parsed-document cache. It checks file existence on disk and never writes.

### `ContentExtractor/` — extractor

The extractor reads the content that eligible links point at and removes duplicate content. Strategy order: [ContentExtractor (`src/core/ContentExtractor/`)](../../../../docs/spec/002-architecture.md#ContentExtractor%20%28%60src/core/ContentExtractor/%60%29).

- **Read boundary.** Extraction reads a linked target only inside the scope root, an `--allow-read` folder, or a file the user named. Paths compare after symbolic link resolution. Rules: [Extraction Read Boundary](../../../../docs/spec/006-behavior.md#Extraction%20Read%20Boundary).
- **One block reason.** Every blocked read reports the same reason text, so output stays consistent.

Boundary: the extractor receives links that the checker already checked; it has no checker dependency.

### `ValidationRules/` — rule layer

The rule layer loads rule settings and runs the enabled rules after link checks. Contract: [Validation configuration and presets](../../../../docs/spec/005-interfaces.md#Validation%20configuration%20and%20presets).

- **Settings before checks.** `loadConfig.ts` layers the personal config under the nearest project config into a per-file rule set and throws on a bad file, unknown rule, or bad plugin. Only the personal config may list plugins; `loadPlugins.ts` loads them.
- **Findings are errors.** `runRules.ts` adds each rule finding, with its rule ID, to the result and counts it as an error; `withRuleId` builds the `[rule-id]` suffix that the report formatters print.
- **Two callers.** The validation workflow and the citation fixer run the rules; the fixer also applies rule edits.

Boundary: rules read the parser output and checked links, and the Obsidian rules inspect vault folders and symlinks; rules never write files.

### `LinkedHeaderContext/` — linked-context query

The linked-context query builds the header, outgoing links, and backlinks for `extract header --extract-linked-content`. Workflow: [Linked-context Backlink Discovery](../../../../docs/spec/006-behavior.md#Linked-context%20Backlink%20Discovery).

- **Exhaustive results.** The backlink filter only removes parse candidates; output equals a full scope scan.
- **Safe fallback.** A filter failure or an empty file-name stem keeps every scope file. A file that the filter cannot read stays a candidate.

Boundary: the query receives the parsed-document cache, checker, extractor, and filter as injected interfaces. Filter detail: [BacklinkCandidateFilter (`src/core/LinkedHeaderContext/BacklinkCandidateFilter.ts`)](../../../../docs/spec/002-architecture.md#BacklinkCandidateFilter%20%28%60src/core/LinkedHeaderContext/BacklinkCandidateFilter.ts%60%29).

### `apply-citation-fixes.ts`, `citationFixer.ts` — citation fixer

The citation fixer repairs broken citation paths and anchors, and turns resolved prose `.md` paths into links, for `validate --fix`. Workflow: [Fix Workflow (`--fix`)](../../../../docs/spec/006-behavior.md#Fix%20Workflow%20%28%60--fix%60%29).

- **All or nothing.** A changed citation or two overlapping edits stop the fix before any write.
- **Safe target.** Write refusal rules: [Core Guarantees](../../../../docs/spec/SPEC.md#Core%20Guarantees).
- **No throw.** The fixer returns a report string; a failure returns a string that starts with `ERROR:`.

Boundary: `citationFixer.ts` only rewrites strings; file reads and writes stay in `apply-citation-fixes.ts`.

### `plain-file-paths.ts` — plain path scanner

The plain path scanner finds paths written as plain text or code. The citation fixer resolves exact files only; rename also resolves directories under the [rename reference contract](../../../../docs/spec/005-interfaces.md#%60jact%20rename%20%3Csource...%3E%20%3Cdestination%3E%60).

- **Two callers only.** The citation fixer and the rename planner call it; validation never does.
- **Exact match.** Resolution uses no file-name search and refuses ambiguous candidates. Directory references with an explicit `./` or `../` base resolve only relative to the note; file references retain both note-folder and scope-root candidates.

Boundary: the scanner parses with the parser's extension set and never writes.

### `rename-markdown-file.ts` — rename planner

The rename planner moves Markdown files and folders and rewrites every link and plain path that the move changes. Workflow: [Rename Workflow (`jact rename`)](../../../../docs/spec/006-behavior.md#Rename%20Workflow%20%28%60jact%20rename%60%29).

- **Refuse before write.** A refused plan means jact wrote nothing.
- **Preserve quoted records.** Parsed blockquotes are excluded from rename reference edits and safety checks. Reference-style links are classified per use, preserving definitions shared with quoted uses under the [rename reference contract](../../../../docs/spec/005-interfaces.md#%60jact%20rename%20%3Csource...%3E%20%3Cdestination%3E%60).
- **Verified apply.** After the moves, a fresh parser re-reads every rewritten link at its final location.
- **Rollback.** A failed apply undoes moves, removes new folders, and restores edited files from backups.

Boundary: `src/cli.ts` and `src/jact-cli.ts` expand globs and pick scope; the planner receives absolute source paths.

### `resolveScope.ts`, `prepare-scope.ts`, `ignoreRules.ts` — scope helpers

The scope helpers find the project root, index it, and skip ignored paths. Order: [Scope Resolution Order](../../../../docs/spec/006-behavior.md#Scope%20Resolution%20Order).

- **Pure lookup.** Scope lookup checks marker files only through an injectable file-system object.
- **Notices, not prints.** Scope preparation returns notices; the caller decides whether to print them.
- **Fixed defaults win.** Ignore rules load `.gitignore` (unless `--allow-gitignore`), then `.jactignore`, then defaults that neither file can negate.

Boundary: the scope helpers never parse Markdown.

### `vaultEscape.ts`, `obsidianVaultView.ts`, `VaultLink/vaultLink.ts` — vault link fixer

`vaultEscape.ts` holds the one check for whether a link target leaves the Obsidian vault; the `obsidian/no-vault-escape-link` rule and `jact vault-link` both call it. `obsidianVaultView.ts` models which vault paths Obsidian shows: it finds the vault's followed folder symlinks once per instance, marks each one unstable when its target is in a `.paseo/worktrees` checkout or it sits in a `sources` folder, maps a real file to the vault path that shows it, and says why Obsidian skips an in-vault path; the `obsidian/no-unindexed-link` and `obsidian/no-unstable-symlink-link` rules and `jact vault-link` all use it. `VaultLink/vaultLink.ts` maps an escaping target to the repo's main checkout, makes a per-file symlink under `sources/` beside the note, and rewrites links for `--all`. Command contract: [`jact vault-link <note> [target]`](../../../../docs/spec/005-interfaces.md#`jact vault-link <note> [target]`).

- **Main checkout only.** A target inside a linked worktree maps to the same repo-relative path in the first entry of `git worktree list --porcelain -z`; a file missing there, or a target that is not a regular file, is refused. A bare repository lists itself first and has no main checkout, so its worktrees are refused. Git variables that point at another repository (`GIT_DIR`, `GIT_WORK_TREE`, and similar) are dropped before git runs.
- **Preserve Git path text.** Repository paths retain whitespace, including a trailing newline. Only the final line separator from `rev-parse --show-toplevel` is removed; NUL-delimited worktree output stays intact.
- **Never overwrite.** An identical symlink is reused; anything else at the symlink path is refused.
- **Reuse what Obsidian shows, if it is stable.** A file already in the vault, or under a stable vault folder symlink, links to that vault path with no new symlink; an in-vault link through a symlink Obsidian skips, through an unstable folder symlink, or through any symlink into a `.paseo/worktrees` checkout, is relinked; a file only an unstable folder symlink shows is refused; paths under dot-named folders are refused.
- **Recoverable note application.** `replaceFile.ts` owns persistent displacement and non-overwriting installation for the [note recovery contract](../../../../docs/spec/005-interfaces.md#Writing%20the%20note); citation fixes keep their unconditional replacement path. The vault link fixer returns the retained recovery path and removes newly created symlinks on refusal or error.

Boundary: `src/cli.ts` parses options and sets exit codes; the module returns results and never prints.

### `computeValidationSummary.ts`, `getLinkClass.ts` — result helpers

The result helpers count link statuses and classify a link as `wiki`, `caret`, or `markdown` for reports. Both are pure functions.

---

## Boundary

Core imports types, shared utilities, and injected services, never the CLI layer or formatters. `apply-citation-fixes.ts`, `rename-markdown-file.ts`, and `VaultLink/vaultLink.ts` apply changes to user files; `replaceFile.ts` owns note replacement primitives.

Four imports cross the layer line:

| Importer | Imports | Why |
|---|---|---|
| `MarkdownParser/mdastAdapter.ts` | `src/validate/validation-disable.ts` | Detects the disable comment |
| `apply-citation-fixes.ts` | `src/validate/validation-disable.ts` | Reports the skip reason |
| `rename-markdown-file.ts` | `src/factories/componentFactory.ts` | Builds a fresh parser to verify an apply |
| `ValidationRules/rules/` (three Obsidian vault rules) | `src/shellArgument.ts` | Quotes paths in the suggested `jact vault-link` command |

`apply-citation-fixes.ts` also prints scan counts to standard output when `--scope` is set.

---

## Version History

Each row records one version of this architecture section.

| Version | Changes |
|---------|---------|
| 1.0.0 | Initial architecture for `src/core` |
| 1.1.0 | 2026-10-07: Aligned to code; removed internal code names to reduce drift |
| 1.2.0 | 2026-10-14: Added recoverable note application ownership and corrected the user-file writer boundary |
| 1.3.0 | 2026-10-23: Rename resolves and preserves directory references without changing the citation fixer's file-only contract |
| 1.4.0 | 2026-11-19: Added the vault link fixer to the write paths and the rule layer to the components; listed the shell-quoting import |
