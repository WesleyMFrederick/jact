import { spawnSync } from "node:child_process";
import {
	chmodSync,
	existsSync,
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	readlinkSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { homedir, tmpdir } from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
	renameMarkdownFiles,
	RenameValidationError,
	type RenameMarkdownFilesDeps,
	type RenameMarkdownFilesResult,
} from "../../src/core/rename-markdown-file.js";
import {
	createFileCache,
	createMarkdownParser,
	createParsedFileCache,
} from "../../src/factories/componentFactory.js";

const testDir = path.dirname(fileURLToPath(import.meta.url));
const repoRoot = path.resolve(testDir, "../..");
const cliPath = path.join(repoRoot, "dist/cli.js");
let workDir: string;
let source: string;
let destination: string;
let incoming: string;
let otherTarget: string;
let movedDirectory: string;
let movedDestination: string;
let outgoingTarget: string;

const originalIncoming = `# Requirements

[Concept](target/card17-conops.md#Overview "title")

[[target/card17-conops#Overview|ConOps]]

[cite: target/card17-conops.md#Overview]

[Concept reference][concept-reference]

[concept-reference]: target/card17-conops.md#Overview

[Other target](other/card17-conops.md)

Literal path: target/card17-conops.md
\`[Code example](target/card17-conops.md)\`
`;

function run(args: string[]): {
	status: number | null;
	stdout: string;
	stderr: string;
} {
	return spawnSync(process.execPath, [cliPath, ...args], {
		cwd: workDir,
		encoding: "utf8",
	});
}

function renameArgs(...extra: string[]): string[] {
	return [
		"rename",
		source,
		path.basename(destination),
		"--scope",
		workDir,
		"--json",
		...extra,
	];
}

describe("jact rename CLI", () => {
	beforeEach(() => {
		workDir = mkdtempSync(path.join(tmpdir(), "jact-rename-cli-test-"));
		source = path.join(workDir, "target", "card17-conops.md");
		destination = path.join(
			workDir,
			"target",
			"card17-concept-of-operations-ConOps.md",
		);
		incoming = path.join(workDir, "card17-requirements.md");
		otherTarget = path.join(workDir, "other", "card17-conops.md");
		movedDirectory = path.join(workDir, "moved", "notes");
		movedDestination = path.join(movedDirectory, path.basename(source));
		outgoingTarget = path.join(workDir, "reference", "shared.md");
		mkdirSync(path.dirname(source), { recursive: true });
		mkdirSync(path.dirname(otherTarget), { recursive: true });
		writeFileSync(source, "# Concept\n\n## Overview\n\nOperations. ^block\n");
		writeFileSync(otherTarget, "# Other concept\n");
		writeFileSync(incoming, originalIncoming);
	});

	afterEach(() => {
		rmSync(workDir, { recursive: true, force: true });
	});

	it("Given parsed links and plain paths When previewed and renamed Then all references follow without changing their formats", () => {
		const preview = run(renameArgs());
		expect(preview.status).toBe(0);
		const previewResult = JSON.parse(
			preview.stdout,
		) as RenameMarkdownFilesResult;
		expect(previewResult).toMatchObject({
			source,
			destination,
			applied: false,
			links: 6,
		});
		expect(previewResult.files).toEqual([
			{ path: realpathSync(incoming), links: 6 },
		]);
		expect(existsSync(destination)).toBe(false);
		expect(readFileSync(incoming, "utf8")).toBe(originalIncoming);

		const applied = run(renameArgs("--fix"));
		expect(applied.status).toBe(0);
		const result = JSON.parse(applied.stdout) as RenameMarkdownFilesResult;
		expect(result).toMatchObject({ applied: true, links: 6 });
		expect(result.backups).toHaveLength(2);
		for (const backup of result.backups) expect(existsSync(backup)).toBe(true);
		expect(existsSync(source)).toBe(false);
		expect(existsSync(destination)).toBe(true);
		expect(readFileSync(destination, "utf8")).toBe(
			"# Concept\n\n## Overview\n\nOperations. ^block\n",
		);
		expect(readFileSync(incoming, "utf8")).toBe(
			originalIncoming
				.split("target/card17-conops.md")
				.join("target/card17-concept-of-operations-ConOps.md")
				.replace(
					"[[target/card17-conops#Overview|ConOps]]",
					"[[target/card17-concept-of-operations-ConOps#Overview|ConOps]]",
				),
		);
		expect(readFileSync(otherTarget, "utf8")).toBe("# Other concept\n");
	});

	it("Given quoted old paths When a note changes folders Then quotes stay byte-identical and normal links are rewritten", () => {
		// Given: nested and lazy-continuation lines belong to the quote too.
		mkdirSync(movedDirectory, { recursive: true });
		mkdirSync(path.dirname(outgoingTarget), { recursive: true });
		writeFileSync(outgoingTarget, "# Shared\n");
		const quoted = [
			"> USER said: triage/old-page.md",
			"> [Old](triage/old-page.md)",
			"lazy continuation: triage/old-page.md",
			"> > [[triage/old-page]]",
			"> ![Old](../reference/shared.md)",
			"> `triage/old-page.md`",
			"",
		].join("\r\n");
		writeFileSync(source, `${quoted}\r\n[Shared](../reference/shared.md)\r\n`);

		// When
		const result = run([
			"rename", source, movedDirectory, "--scope", workDir, "--fix",
		]);

		// Then
		expect(result.status, result.stderr).toBe(0);
		expect(result.stdout).toContain("skipped (quoted)");
		expect(readFileSync(movedDestination, "utf8")).toBe(
			`${quoted}\r\n[Shared](../../reference/shared.md)\r\n`,
		);
	});

	it("Given quoted incoming links When their target is renamed Then only the normal link changes and both modes report skipped quotes", () => {
		// Given
		const quoted = "> [Recorded](target/card17-conops.md)\n> target/card17-conops.md\n";
		writeFileSync(incoming, `${quoted}\n[Current](target/card17-conops.md)\n`);

		// When: preview is read-only; apply uses the same quoted-reference policy.
		const preview = run(renameArgs());
		expect(preview.status, preview.stderr).toBe(0);
		expect(readFileSync(incoming, "utf8")).toBe(`${quoted}\n[Current](target/card17-conops.md)\n`);
		const result = run(renameArgs("--fix"));

		// Then
		expect(result.status, result.stderr).toBe(0);
		for (const output of [preview.stdout, result.stdout]) {
			expect(JSON.parse(output)).toMatchObject({
				links: 1,
				skipped: [
					{ line: 1, raw: "[Recorded](target/card17-conops.md)", status: "skipped (quoted)" },
					{ line: 2, raw: "target/card17-conops.md", status: "skipped (quoted)" },
				],
			});
		}
		expect(readFileSync(incoming, "utf8")).toBe(
			`${quoted}\n[Current](target/card17-concept-of-operations-ConOps.md)\n`,
		);
	});

	it.each([
		["[Live][shared]", "[Live]"],
		["[shared][]", "[shared]"],
		["[shared]", "[shared]"],
		["![Live][shared]", "![Live]"],
	])("Given a quoted definition and ordinary %s When moved Then only that use is inlined and the quoted bytes stay unchanged", (usage, label) => {
		// Given
		mkdirSync(movedDirectory, { recursive: true });
		mkdirSync(path.dirname(outgoingTarget), { recursive: true });
		writeFileSync(outgoingTarget, "# Shared\n");
		const quoted = '> [shared]: ../reference/shared.md#Shared "A title"\n>\n> [Recorded][shared]\n';
		writeFileSync(source, `${quoted}\n${usage}\n`);

		// When
		const preview = run(["rename", source, movedDirectory, "--scope", workDir, "--json"]);
		expect(preview.status, preview.stderr).toBe(0);
		expect(readFileSync(source, "utf8")).toBe(`${quoted}\n${usage}\n`);
		const applied = run(["rename", source, movedDirectory, "--scope", workDir, "--json", "--fix"]);

		// Then
		expect(applied.status, applied.stderr).toBe(0);
		expect(readFileSync(movedDestination, "utf8")).toBe(
			`${quoted}\n${label}(../../reference/shared.md#Shared "A title")\n`,
		);
		expect(JSON.parse(applied.stdout).skipped).toEqual(expect.arrayContaining([
			expect.objectContaining({ line: 3, raw: "[Recorded][shared]", status: "skipped (quoted)" }),
		]));
	});

	it.each([
		["shared(.md", "shared%28.md", ""],
		["shared).md", "shared%29.md", ""],
		["shared().md", "shared%28%29.md", ""],
		["shared(.md", "shared%28.md", "!"],
		["shared).md", "shared%29.md", "!"],
		["shared().md", "shared%28%29.md", "!"],
	])("Given a protected definition targeting %s When moving an ordinary %s %sreference Then its expanded destination stays valid Markdown", (filename, encodedFilename, imagePrefix) => {
		// Given
		mkdirSync(movedDirectory, { recursive: true });
		mkdirSync(path.dirname(outgoingTarget), { recursive: true });
		writeFileSync(path.join(path.dirname(outgoingTarget), filename), "# Shared\n");
		const quoted = `> [shared]: <../reference/${filename}>\n>\n> [Recorded][shared]\n`;
		const original = `${quoted}\n${imagePrefix}[Live][shared]\n`;
		writeFileSync(source, original);

		// When
		const preview = run(["rename", source, movedDirectory, "--scope", workDir, "--json"]);
		expect(preview.status, preview.stderr).toBe(0);
		expect(readFileSync(source, "utf8")).toBe(original);
		const applied = run(["rename", source, movedDirectory, "--scope", workDir, "--json", "--fix"]);

		// Then
		expect(applied.status, applied.stderr).toBe(0);
		expect(readFileSync(movedDestination, "utf8")).toBe(
			`${quoted}\n${imagePrefix}[Live](../../reference/${encodedFilename})\n`,
		);
	});

	it("Given quoted and ordinary uses of an unquoted definition When moved Then the shared definition and quote stay unchanged and the ordinary use follows", () => {
		// Given
		mkdirSync(movedDirectory, { recursive: true });
		mkdirSync(path.dirname(outgoingTarget), { recursive: true });
		writeFileSync(outgoingTarget, "# Shared\n");
		const quoted = "> [Recorded][shared]\n";
		const definition = "[shared]: ../reference/shared.md\n";
		writeFileSync(source, `${quoted}\n${definition}\n[Live][shared]\n`);

		// When
		const applied = run(["rename", source, movedDirectory, "--scope", workDir, "--json", "--fix"]);

		// Then
		expect(applied.status, applied.stderr).toBe(0);
		expect(readFileSync(movedDestination, "utf8")).toBe(
			`${quoted}\n${definition}\n[Live](../../reference/shared.md)\n`,
		);
		expect(JSON.parse(applied.stdout).skipped).toEqual(expect.arrayContaining([
			expect.objectContaining({ line: 1, raw: "[Recorded][shared]", status: "skipped (quoted)" }),
		]));
	});

	it("Given a quoted broken definition used outside the quote When previewed or applied Then the ordinary broken use refuses without writing", () => {
		// Given
		const original = "> [shared]: ../missing.md\n\n[Broken outside][shared]\n";
		writeFileSync(source, original);

		// When / Then
		for (const flags of [[], ["--fix"]]) {
			const result = run(["rename", source, movedDirectory, "--scope", workDir, ...flags]);
			expect(result.status, result.stderr).toBe(1);
			expect(result.stderr).toContain("outgoing link at line 3 does not resolve");
			expect(readFileSync(source, "utf8")).toBe(original);
			expect(existsSync(movedDestination)).toBe(false);
			expect(readdirSync(path.dirname(source))).toEqual([path.basename(source)]);
		}
	});

	it("Given only quoted uses of a broken unquoted definition When moved Then the quoted use is reported and does not block", () => {
		// Given
		const original = "> [Recorded][shared]\n\n[shared]: ../missing.md\n";
		mkdirSync(movedDirectory, { recursive: true });
		writeFileSync(source, original);

		// When
		const result = run(["rename", source, movedDirectory, "--scope", workDir, "--json", "--fix"]);

		// Then
		expect(result.status, result.stderr).toBe(0);
		expect(readFileSync(movedDestination, "utf8")).toBe(original);
		expect(JSON.parse(result.stdout).skipped).toEqual(expect.arrayContaining([
			expect.objectContaining({ line: 1, raw: "[Recorded][shared]", status: "skipped (quoted)" }),
		]));
	});

	it("Given a quoted incoming definition used outside the quote When its target is renamed Then the ordinary use follows and the quote stays unchanged", () => {
		// Given
		const quoted = "> [shared]: target/card17-conops.md\n>\n> [Recorded][shared]\n";
		writeFileSync(incoming, `${quoted}\n[Current][shared]\n`);

		// When
		const result = run(renameArgs("--fix"));

		// Then
		expect(result.status, result.stderr).toBe(0);
		expect(readFileSync(incoming, "utf8")).toBe(
			`${quoted}\n[Current](target/card17-concept-of-operations-ConOps.md)\n`,
		);
		expect(JSON.parse(result.stdout).skipped).toEqual(expect.arrayContaining([
			expect.objectContaining({ line: 3, raw: "[Recorded][shared]", status: "skipped (quoted)" }),
		]));
	});

	it("moves into a directory and updates incoming and outgoing links", () => {
		mkdirSync(movedDirectory, { recursive: true });
		mkdirSync(path.dirname(outgoingTarget), { recursive: true });
		writeFileSync(outgoingTarget, "# Shared\n");
		writeFileSync(
			source,
			"# Concept\n\n[Shared](../reference/shared.md)\n\n[[../reference/shared|Shared]]\n\n[cite: ../reference/shared.md#Shared]\n",
		);

		const preview = run([
			"rename",
			source,
			movedDirectory,
			"--scope",
			workDir,
			"--json",
		]);
		expect(preview.status).toBe(0);
		expect(JSON.parse(preview.stdout)).toMatchObject({
			source,
			destination: movedDestination,
			applied: false,
			links: 9,
		});
		expect(existsSync(movedDestination)).toBe(false);

		const applied = run([
			"rename",
			source,
			movedDirectory,
			"--scope",
			workDir,
			"--json",
			"--fix",
		]);
		expect(applied.status).toBe(0);
		expect(existsSync(source)).toBe(false);
		expect(readFileSync(movedDestination, "utf8")).toBe(
			"# Concept\n\n[Shared](../../reference/shared.md)\n\n[[../../reference/shared|Shared]]\n\n[cite: ../../reference/shared.md#Shared]\n",
		);
		expect(readFileSync(incoming, "utf8")).toContain(
			"moved/notes/card17-conops.md#Overview",
		);
		expect(readFileSync(incoming, "utf8")).toContain(
			"[[moved/notes/card17-conops#Overview|ConOps]]",
		);
	});

	it("fails closed when the destination already exists", () => {
		writeFileSync(destination, "# Collision\n");

		const result = run(renameArgs("--fix"));

		expect(result.status).toBe(1);
		expect(result.stderr).toContain("Destination already exists");
		expect(existsSync(source)).toBe(true);
		expect(readFileSync(destination, "utf8")).toBe("# Collision\n");
		expect(readFileSync(incoming, "utf8")).toBe(originalIncoming);
	});

	it("rejects moves outside scope before writing", () => {
		const result = run([
			"rename",
			source,
			"../moved.md",
			"--scope",
			workDir,
			"--fix",
		]);

		expect(result.status).toBe(1);
		expect(result.stderr).toContain("outside the rename scope");
		expect(existsSync(source)).toBe(true);
		expect(readFileSync(incoming, "utf8")).toBe(originalIncoming);
	});
});

let batchDir: string;

function runBatch(args: string[]): {
	status: number | null;
	stdout: string;
	stderr: string;
} {
	return spawnSync(
		process.execPath,
		[cliPath, "rename", ...args, "--scope", batchDir, "--json"],
		{ cwd: batchDir, encoding: "utf8" },
	);
}

function writeTree(files: Record<string, string>): void {
	for (const [relative, content] of Object.entries(files)) {
		const filePath = path.join(batchDir, relative);
		mkdirSync(path.dirname(filePath), { recursive: true });
		writeFileSync(filePath, content);
	}
}

/** Every file and directory under batchDir (relative), with file contents; backups excluded unless requested. */
function snapshot(
	directory = batchDir,
	options: { includeBackups?: boolean } = {},
): Record<string, string | null> {
	const entries: Record<string, string | null> = {};
	for (const entry of readdirSync(directory, { withFileTypes: true })) {
		const entryPath = path.join(directory, entry.name);
		const relative = path.relative(batchDir, entryPath);
		if (entry.isDirectory()) {
			entries[`${relative}/`] = null;
			Object.assign(entries, snapshot(entryPath, options));
		} else if (options.includeBackups || !entry.name.endsWith(".bak")) {
			entries[relative] = readFileSync(entryPath, "utf8");
		}
	}
	return entries;
}

describe("jact rename CLI batch moves", () => {
	beforeEach(() => {
		batchDir = mkdtempSync(path.join(tmpdir(), "jact-bulk-rename-cli-test-"));
	});

	afterEach(() => {
		rmSync(batchDir, { recursive: true, force: true });
	});

	it("Given two linked files When moved into a missing nested directory Then links between them and from outside resolve", () => {
		// Given
		writeTree({
			"a.md": "# A\n\n[B](b.md)\n\n[[b]]\n",
			"b.md": "# B\n\n[A](a.md#A)\n\n[Ref](ref/shared.md)\n",
			"ref/shared.md": "# Shared\n",
			"index.md": "# Index\n\n[A](a.md)\n\n[B](b.md#B)\n",
		});
		const before = snapshot(batchDir, { includeBackups: true });

		// When
		const preview = runBatch(["a.md", "b.md", "new/dir/"]);

		// Then
		expect(preview.status).toBe(0);
		const plan = JSON.parse(preview.stdout) as RenameMarkdownFilesResult;
		expect(plan.source).toBeUndefined();
		expect(plan.applied).toBe(false);
		expect(plan.moves).toEqual([
			{
				kind: "file",
				source: path.join(realpathSync(batchDir), "a.md"),
				destination: path.join(realpathSync(batchDir), "new/dir/a.md"),
			},
			{
				kind: "file",
				source: path.join(realpathSync(batchDir), "b.md"),
				destination: path.join(realpathSync(batchDir), "new/dir/b.md"),
			},
		]);
		expect(plan.directories).toEqual([
			path.join(realpathSync(batchDir), "new"),
			path.join(realpathSync(batchDir), "new/dir"),
		]);
		expect(existsSync(path.join(batchDir, "new"))).toBe(false);
		expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);

		// When
		const applied = runBatch(["a.md", "b.md", "new/dir/", "--fix"]);

		// Then
		expect(applied.status).toBe(0);
		const result = snapshot();
		expect(result["a.md"]).toBeUndefined();
		expect(result["b.md"]).toBeUndefined();
		expect(result["new/dir/a.md"]).toBe("# A\n\n[B](b.md)\n\n[[b]]\n");
		expect(result["new/dir/b.md"]).toBe(
			"# B\n\n[A](a.md#A)\n\n[Ref](../../ref/shared.md)\n",
		);
		expect(result["index.md"]).toBe(
			"# Index\n\n[A](new/dir/a.md)\n\n[B](new/dir/b.md#B)\n",
		);
	});

	it("Given a folder with a subfolder and an image When moved into an existing directory Then the tree keeps its shape and outside links follow", () => {
		// Given
		writeTree({
			"notes/old-folder/one.md":
				"# One\n\n[Two](sub/two.md)\n\n![pic](img/p.png)\n\n[Outside](../../index.md)\n",
			"notes/old-folder/sub/two.md": "# Two\n\n[One](../one.md)\n",
			"notes/old-folder/img/p.png": "PNG",
			"index.md":
				"# Index\n\n[One](notes/old-folder/one.md)\n\n[Two](notes/old-folder/sub/two.md#Two)\n\n[Diagram](notes/old-folder/img/p.png)\n",
		});
		mkdirSync(path.join(batchDir, "archive"));
		const before = snapshot(batchDir, { includeBackups: true });

		// When
		const preview = runBatch(["notes/old-folder", "archive"]);

		// Then
		expect(preview.status).toBe(0);
		expect(JSON.parse(preview.stdout)).toMatchObject({ applied: false });
		expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);

		// When
		const applied = runBatch(["notes/old-folder", "archive", "--fix"]);

		// Then
		expect(applied.status).toBe(0);
		const plan = JSON.parse(applied.stdout) as RenameMarkdownFilesResult;
		expect(plan.moves).toEqual([
			{
				kind: "directory",
				source: path.join(realpathSync(batchDir), "notes/old-folder"),
				destination: path.join(realpathSync(batchDir), "archive/old-folder"),
				movedFiles: 3,
			},
		]);
		expect(snapshot()).toEqual({
			"archive/": null,
			"archive/old-folder/": null,
			"archive/old-folder/img/": null,
			"archive/old-folder/img/p.png": "PNG",
			"archive/old-folder/one.md":
				"# One\n\n[Two](sub/two.md)\n\n![pic](img/p.png)\n\n[Outside](../../index.md)\n",
			"archive/old-folder/sub/": null,
			"archive/old-folder/sub/two.md": "# Two\n\n[One](../one.md)\n",
			"index.md":
				"# Index\n\n[One](archive/old-folder/one.md)\n\n[Two](archive/old-folder/sub/two.md#Two)\n\n[Diagram](archive/old-folder/img/p.png)\n",
			"notes/": null,
		});
	});

	it("Given a folder When moved to a nonexistent path Then that exact path holds its files, rewritten links, and original backup", () => {
		const originalOne =
			"# One\n\n[Two](sub/two.md)\n\n![pic](img/p.png)\n\n[Shared](../../ref/shared.md)\n";
		writeTree({
			"notes/old-folder/one.md": originalOne,
			"notes/old-folder/sub/two.md": "# Two\n\n[One](../one.md)\n",
			"notes/old-folder/img/p.png": "PNG",
			"ref/shared.md": "# Shared\n",
			"index.md":
				"# Index\n\n[One](notes/old-folder/one.md#One)\n\n[Two](notes/old-folder/sub/two.md)\n\n[Diagram](notes/old-folder/img/p.png)\n",
		});

		const applied = runBatch([
			"notes/old-folder",
			"archive/deep/renamed",
			"--fix",
		]);

		expect(applied.status).toBe(0);
		const result = JSON.parse(applied.stdout) as RenameMarkdownFilesResult;
		expect(result.moves).toEqual([
			{
				kind: "directory",
				source: path.join(realpathSync(batchDir), "notes/old-folder"),
				destination: path.join(realpathSync(batchDir), "archive/deep/renamed"),
				movedFiles: 3,
			},
		]);
		expect(snapshot()).toEqual({
			"archive/": null,
			"archive/deep/": null,
			"archive/deep/renamed/": null,
			"archive/deep/renamed/img/": null,
			"archive/deep/renamed/img/p.png": "PNG",
			"archive/deep/renamed/one.md":
				"# One\n\n[Two](sub/two.md)\n\n![pic](img/p.png)\n\n[Shared](../../../ref/shared.md)\n",
			"archive/deep/renamed/sub/": null,
			"archive/deep/renamed/sub/two.md": "# Two\n\n[One](../one.md)\n",
			"index.md":
				"# Index\n\n[One](archive/deep/renamed/one.md#One)\n\n[Two](archive/deep/renamed/sub/two.md)\n\n[Diagram](archive/deep/renamed/img/p.png)\n",
			"notes/": null,
			"ref/": null,
			"ref/shared.md": "# Shared\n",
		});
		const movedOne = path.join(
			realpathSync(batchDir),
			"archive/deep/renamed/one.md",
		);
		const backups = result.backups.filter(
			(backup) => backup.startsWith(`${movedOne}.`) && backup.endsWith(".bak"),
		);
		expect(backups).toHaveLength(1);
		for (const backup of backups) {
			expect(existsSync(backup)).toBe(true);
			expect(readFileSync(backup, "utf8")).toBe(originalOne);
		}
	});

	it.each([
		{
			name: "fully escaped prose",
			example: String.raw`\!\[\[notes/p.png\]\]`,
			plainPath: false,
		},
		{
			name: "escaped brackets",
			example: String.raw`!\[\[notes/p.png\]\]`,
			plainPath: false,
		},
		{
			name: "inline code",
			example: "`![[notes/p.png]]`",
			plainPath: true,
		},
		{
			name: "backtick fenced code",
			example: "```markdown\r\n![[notes/p.png]]\r\n```",
			plainPath: true,
		},
		{
			name: "tilde fenced code",
			example: "~~~markdown\r\n![[notes/p.png]]\r\n~~~",
			plainPath: true,
		},
	])(
		"Given a wiki embed example in $name When moving its mentioned directory Then it does not block the move and exact code paths follow",
		({ example, plainPath }) => {
			const examples = `# Syntax examples\r\n\r\n${example}\r\n`;
			const expectedExamples = plainPath
				? examples.replace("notes/p.png", "archive/p.png")
				: examples;
			writeTree({
				"notes/a.md": "# A\n",
				"notes/p.png": "PNG",
				"index.md": "# Index\n\n[[notes/a.md]]\n\n\\![[notes/a.md]]\n",
				"examples.md": examples,
			});

			const applied = runBatch(["notes", "archive", "--fix"]);

			expect(applied.status).toBe(0);
			expect(snapshot()).toEqual({
				"archive/": null,
				"archive/a.md": "# A\n",
				"archive/p.png": "PNG",
				"index.md": "# Index\n\n[[archive/a.md]]\n\n\\![[archive/a.md]]\n",
				"examples.md": expectedExamples,
			});
			expect(readFileSync(path.join(batchDir, "examples.md"))).toEqual(
				Buffer.from(expectedExamples),
			);
		},
	);

	it.each([
		{ name: "wiki", embed: "![[notes/p.png]]" },
		{ name: "Markdown", embed: "![p](notes/p.png)" },
		{ name: "bracketed-caption Markdown", embed: "![[caption]](notes/p.png)" },
	])(
		"Given a real incoming $name image embed When moving its directory Then it refuses with exit 1 and leaves the entire tree unchanged",
		({ embed }) => {
			writeTree({
				"notes/a.md": "# A\n",
				"notes/p.png": "PNG",
				"index.md": "# Index\n\n[[notes/a.md]]\n",
				"embeds.md": `# Diagram\n\n${embed}\n`,
			});
			const before = snapshot(batchDir, { includeBackups: true });

			const result = runBatch(["notes", "archive", "--fix"]);

			expect(result.status).toBe(1);
			expect(result.stderr).toContain("image embeds");
			expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);
		},
	);

	it.each([
		{
			name: "wiki",
			embed: "![[img/p.png|*Alias]] after*",
		},
		{
			name: "wiki inside an ordinary link caption",
			embed: "[before _text ![[img/p.png|Alias_]] after](../guide.md)",
		},
		{
			name: "Markdown",
			embed: "![Diagram](img/p.png)",
		},
		{
			name: "Markdown with formatted wiki-like caption text",
			embed: "![before [![[img/other.png|**Alias]] after**](../guide.md)](img/p.png)",
		},
	])(
		"Given a source note with a $name embed When moved away from its stationary image Then it refuses and leaves the entire tree unchanged",
		({ embed }) => {
			writeTree({
				"notes/a.md": `# A\n\n${embed}\n`,
				"notes/img/p.png": "PNG",
				"guide.md": "# Guide\n",
				"index.md": "# Index\n\n[A](notes/a.md)\n",
			});
			const before = snapshot(batchDir, { includeBackups: true });

			const result = runBatch(["notes/a.md", "archive/deep/", "--fix"]);

			expect(result.status).toBe(1);
			expect(result.stderr).toContain("image embeds");
			expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);
		},
	);

	it("Given a wiki embed with cross-boundary formatting elsewhere When renaming an unrelated note Then the move and incoming and outgoing citation rewrites succeed", () => {
		const diagram = "# Diagram\r\n\r\n![[img/p.png|*Alias]] after*\r\n";
		writeTree({
			"notes/a.md": "# A\n\n[Shared](../ref/shared.md)\n",
			"ref/shared.md": "# Shared\n",
			"index.md": "# Index\n\n[A](notes/a.md#A)\n",
			"diagram.md": diagram,
			"img/p.png": "PNG",
		});

		const result = runBatch(["notes/a.md", "archive/deep/", "--fix"]);

		expect(result.status).toBe(0);
		expect(JSON.parse(result.stdout)).toMatchObject({ applied: true });
		expect(snapshot()).toEqual({
			"archive/": null,
			"archive/deep/": null,
			"archive/deep/a.md": "# A\n\n[Shared](../../ref/shared.md)\n",
			"notes/": null,
			"ref/": null,
			"ref/shared.md": "# Shared\n",
			"index.md": "# Index\n\n[A](archive/deep/a.md#A)\n",
			"diagram.md": diagram,
			"img/": null,
			"img/p.png": "PNG",
		});
	});

	it("Given an incoming reference image When moving its directory Then its definition follows the image and its usage stays unchanged", () => {
		writeTree({
			"notes/a.md": "# A\n",
			"notes/p.png": "PNG",
			"index.md": "# Index\n\n[[notes/a.md]]\n",
			"diagram.md":
				'# Diagram\n\n![p][diagram]\n\n[diagram]: notes/p.png "Diagram"\n',
		});

		const applied = runBatch(["notes", "archive", "--fix"]);

		expect(applied.status).toBe(0);
		expect(snapshot()).toEqual({
			"archive/": null,
			"archive/a.md": "# A\n",
			"archive/p.png": "PNG",
			"index.md": "# Index\n\n[[archive/a.md]]\n",
			"diagram.md":
				'# Diagram\n\n![p][diagram]\n\n[diagram]: archive/p.png "Diagram"\n',
		});
	});

	it("Given a real wiki image embed within a directory When moving the whole directory Then the embed bytes stay unchanged beside its target", () => {
		const originalNote = "# A\r\n\r\n![[img/p.png]]\r\n";
		writeTree({
			"notes/a.md": originalNote,
			"notes/img/p.png": "PNG",
			"index.md": "# Index\n\n[[notes/a.md]]\n",
		});
		const originalBytes = readFileSync(path.join(batchDir, "notes/a.md"));

		const applied = runBatch(["notes", "archive", "--fix"]);

		expect(applied.status).toBe(0);
		expect(snapshot()).toEqual({
			"archive/": null,
			"archive/a.md": originalNote,
			"archive/img/": null,
			"archive/img/p.png": "PNG",
			"index.md": "# Index\n\n[[archive/a.md]]\n",
		});
		expect(readFileSync(path.join(batchDir, "archive/a.md"))).toEqual(
			originalBytes,
		);
	});

	it.each(["file", "folder"])(
		"Given a $0 shortcut inside a folder When moving the folder Then jact stops without changing files",
		(kind) => {
			writeTree({
				"notes/sub/one.md": "# One\n",
				"ref/shared.md": "# Shared\n",
				"index.md": "# Index\n\n[One](notes/sub/one.md)\n",
			});
			const outside = mkdtempSync(path.join(tmpdir(), "jact-rename-outside-"));
			const content = `# Outside\n\n[Shared](${path.join(batchDir, "ref/shared.md")})\n`;
			const outsideFile = path.join(outside, "outside.md");
			const target = kind === "file" ? outsideFile : outside;
			const shortcut = path.join(
				batchDir,
				"notes/sub",
				kind === "file" ? "alias.md" : "alias",
			);
			writeFileSync(outsideFile, content);
			symlinkSync(target, shortcut);

			try {
				const result = runBatch(["notes", "archive/notes", "--fix"]);

				expect(result.status).toBe(1);
				expect(result.stderr).toContain(shortcut);
				expect(readlinkSync(shortcut)).toBe(target);
				expect(readFileSync(outsideFile, "utf8")).toBe(content);
				expect(
					readFileSync(path.join(batchDir, "notes/sub/one.md"), "utf8"),
				).toBe("# One\n");
				expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe(
					"# Index\n\n[One](notes/sub/one.md)\n",
				);
				expect(existsSync(path.join(batchDir, "archive"))).toBe(false);
			} finally {
				rmSync(outside, { recursive: true, force: true });
			}
		},
	);

	it.each([
		{ shortcutKind: "file", referenceKind: "plain" },
		{ shortcutKind: "file", referenceKind: "markdown" },
	])(
		"Given an affected external $referenceKind note through a $shortcutKind shortcut When renamed Then preview and apply refuse before any writes",
		({ shortcutKind, referenceKind }) => {
			writeTree({
				"data/old.json": '{"value":1}\n',
				"a-index.md": "# Index\n\nSee data/old.json.\n",
			});
			const outside = mkdtempSync(`${batchDir}-outside-`);
			const outsideFile = path.join(outside, "outside.md");
			const movedFile = realpathSync(path.join(batchDir, "data/old.json"));
			const reference =
				referenceKind === "plain"
					? `See ${movedFile}.`
					: `[Data](${movedFile})`;
			const content = `# Outside\n\n${reference}\n`;
			writeFileSync(outsideFile, content);
			const shortcut = path.join(
				batchDir,
				shortcutKind === "file" ? "z-alias.md" : "z-alias",
			);
			const shortcutTarget = shortcutKind === "file" ? outsideFile : outside;
			symlinkSync(shortcutTarget, shortcut);
			const scopeEntries = readdirSync(batchDir).sort();

			try {
				for (const extra of [[], ["--fix"]]) {
					const result = runBatch([
						"data/old.json",
						"archive/nested/new.json",
						...extra,
					]);

					expect(result.status).toBe(1);
					expect(result.stderr).toContain(
						"Reference note is outside the rename scope",
					);
					expect(result.stderr).toContain(realpathSync(outsideFile));
					expect(readFileSync(movedFile, "utf8")).toBe('{"value":1}\n');
					expect(readFileSync(path.join(batchDir, "a-index.md"), "utf8")).toBe(
						"# Index\n\nSee data/old.json.\n",
					);
					expect(readFileSync(outsideFile, "utf8")).toBe(content);
					expect(readlinkSync(shortcut)).toBe(shortcutTarget);
					expect(existsSync(path.join(batchDir, "archive"))).toBe(false);
					expect(readdirSync(batchDir).sort()).toEqual(scopeEntries);
					expect(readdirSync(path.join(batchDir, "data"))).toEqual(["old.json"]);
					expect(readdirSync(outside)).toEqual(["outside.md"]);
				}
			} finally {
				rmSync(outside, { recursive: true, force: true });
			}
		},
	);

	it.each(["plain", "markdown"])(
		"Given an external %s note behind a folder shortcut When renamed Then the scan skips the shortcut and the external note stays unchanged",
		(referenceKind) => {
			writeTree({
				"data/old.json": '{"value":1}\n',
				"a-index.md": "# Index\n\nSee data/old.json.\n",
			});
			const outside = mkdtempSync(`${batchDir}-outside-`);
			const outsideFile = path.join(outside, "outside.md");
			const movedFile = realpathSync(path.join(batchDir, "data/old.json"));
			const content = `# Outside\n\n${
				referenceKind === "plain" ? `See ${movedFile}.` : `[Data](${movedFile})`
			}\n`;
			writeFileSync(outsideFile, content);
			const shortcut = path.join(batchDir, "z-alias");
			symlinkSync(outside, shortcut);

			try {
				for (const extra of [[], ["--fix"]]) {
					const result = runBatch([
						"data/old.json",
						"archive/nested/new.json",
						...extra,
					]);

					expect(result.status, result.stderr).toBe(0);
					expect(readFileSync(outsideFile, "utf8")).toBe(content);
					expect(readlinkSync(shortcut)).toBe(outside);
					expect(readdirSync(outside)).toEqual(["outside.md"]);
				}
				expect(readFileSync(path.join(batchDir, "a-index.md"), "utf8")).toBe(
					"# Index\n\nSee archive/nested/new.json.\n",
				);
				expect(existsSync(path.join(batchDir, "archive/nested/new.json"))).toBe(
					true,
				);
			} finally {
				rmSync(outside, { recursive: true, force: true });
			}
		},
	);

	it("Given an internal folder shortcut and an unaffected external note When renamed Then affected in-scope references update and external files stay unchanged", () => {
		writeTree({
			".gitignore": "notes/\n",
			"data/old.json": '{"value":1}\n',
			"a-index.md": "# Index\n\nSee data/old.json.\n",
			"notes/linked.md": `# Linked\n\nSee ${path.join(batchDir, "data/old.json")}:12.\n`,
		});
		const internalTarget = path.join(batchDir, "notes");
		const internalShortcut = path.join(batchDir, "z-internal");
		symlinkSync(internalTarget, internalShortcut);
		const outside = mkdtempSync(`${batchDir}-outside-`);
		const outsideFile = path.join(outside, "unaffected.md");
		const outsideContent = `# Unaffected\n\nSee ${path.join(outside, "untouched.json")}.\n`;
		writeFileSync(outsideFile, outsideContent);
		writeFileSync(path.join(outside, "untouched.json"), '{"untouched":true}\n');
		const externalShortcut = path.join(batchDir, "z-external");
		symlinkSync(outside, externalShortcut);
		const outsideEntries = readdirSync(outside).sort();

		try {
			const preview = runBatch(["data/old.json", "archive/nested/new.json"]);
			expect(preview.status).toBe(0);
			expect(readFileSync(path.join(batchDir, "data/old.json"), "utf8")).toBe(
				'{"value":1}\n',
			);
			expect(existsSync(path.join(batchDir, "archive"))).toBe(false);

			const applied = runBatch([
				"data/old.json",
				"archive/nested/new.json",
				"--fix",
			]);
			expect(applied.status, applied.stderr).toBe(0);
			expect(existsSync(path.join(batchDir, "data/old.json"))).toBe(false);
			const finalTarget = realpathSync(
				path.join(batchDir, "archive/nested/new.json"),
			);
			expect(readFileSync(finalTarget, "utf8")).toBe('{"value":1}\n');
			expect(readFileSync(path.join(batchDir, "a-index.md"), "utf8")).toBe(
				"# Index\n\nSee archive/nested/new.json.\n",
			);
			expect(readFileSync(path.join(internalShortcut, "linked.md"), "utf8")).toBe(
				`# Linked\n\nSee ${finalTarget}:12.\n`,
			);
			expect(readlinkSync(internalShortcut)).toBe(internalTarget);
			expect(readlinkSync(externalShortcut)).toBe(outside);
			expect(readFileSync(outsideFile, "utf8")).toBe(outsideContent);
			expect(readFileSync(path.join(outside, "untouched.json"), "utf8")).toBe(
				'{"untouched":true}\n',
			);
			expect(readdirSync(outside).sort()).toEqual(outsideEntries);
		} finally {
			rmSync(outside, { recursive: true, force: true });
		}
	});

	it("Given an existing bracketed filename When renamed Then only that file moves and the destination is a filename", () => {
		writeTree({
			"notes/[ab].md": "# Literal\n",
			"notes/a.md": "# A\n",
			"notes/b.md": "# B\n",
		});

		const applied = runBatch(["notes/[ab].md", "new.md", "--fix"]);

		expect(applied.status).toBe(0);
		expect(snapshot()).toEqual({
			"notes/": null,
			"notes/new.md": "# Literal\n",
			"notes/a.md": "# A\n",
			"notes/b.md": "# B\n",
		});
	});

	it("Given a glob source When moved Then every match lands under the destination directory", () => {
		// Given
		writeTree({
			"concepts/x.md": "# X\n\n[Y](y.md)\n",
			"concepts/y.md": "# Y\n",
			"concepts/keep.txt": "text",
			"index.md": "# Index\n\n[X](concepts/x.md)\n",
		});
		const before = snapshot(batchDir, { includeBackups: true });

		// When
		const preview = runBatch(["concepts/*.md", "archive"]);

		// Then
		expect(preview.status).toBe(0);
		expect(JSON.parse(preview.stdout)).toMatchObject({ applied: false });
		expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);

		// When
		const applied = runBatch(["concepts/*.md", "archive", "--fix"]);

		// Then
		expect(applied.status).toBe(0);
		expect(snapshot()).toEqual({
			"archive/": null,
			"archive/x.md": "# X\n\n[Y](y.md)\n",
			"archive/y.md": "# Y\n",
			"concepts/": null,
			"concepts/keep.txt": "text",
			"index.md": "# Index\n\n[X](archive/x.md)\n",
		});
	});

	it("Given a non-Markdown file When previewed and renamed Then plain paths retain code, command and line suffixes", () => {
		const note = [
			"# Guide",
			"",
			"Read ../data/results.json.",
			"`../data/results.json:12`",
			"```sh",
			"cat \"../data/results.json\"",
			"```",
			"/goal plan:../data/results.json",
			"[Results](../data/results.json)",
			"",
		].join("\n");
		writeTree({
			"docs/note.md": note,
			"data/results.json": "{\"ok\":true}\n",
		});
		const before = snapshot();

		const preview = runBatch(["data/results.json", "output.json"]);

		expect(preview.status).toBe(0);
		expect(JSON.parse(preview.stdout)).toMatchObject({
			applied: false,
			links: 5,
			backups: [],
		});
		expect(snapshot()).toEqual(before);

		const applied = runBatch(["data/results.json", "output.json", "--fix"]);

		expect(applied.status).toBe(0);
		expect(readFileSync(path.join(batchDir, "docs/note.md"), "utf8")).toBe(
			note.replaceAll("../data/results.json", "../data/output.json"),
		);
		expect(readFileSync(path.join(batchDir, "data/output.json"), "utf8")).toBe(
			"{\"ok\":true}\n",
		);
		expect(existsSync(path.join(batchDir, "data/results.json"))).toBe(false);
		const result = JSON.parse(applied.stdout) as RenameMarkdownFilesResult;
		expect(result.backups).toHaveLength(2);
		expect(result.backups.map((backup) => readFileSync(backup, "utf8")).sort())
			.toEqual([note, "{\"ok\":true}\n"].sort());
	});

	it("Given absolute and tilde paths to a binary file When renamed Then path styles and file bytes survive", () => {
		const target = path.join(realpathSync(batchDir), "data/blob.bin");
		const nextTarget = path.join(realpathSync(batchDir), "data/moved.bin");
		const tilde = `~/${path.relative(homedir(), target)}`;
		const nextTilde = `~/${path.relative(homedir(), nextTarget)}`;
		const note = `# Binary\n\n\`${target}:12\`\n\n\`${tilde}\`\n`;
		const bytes = Buffer.from([0, 255, 128, 10, 0]);
		writeTree({ "index.md": note, "data/blob.bin": "" });
		writeFileSync(target, bytes);

		const applied = runBatch(["data/blob.bin", "moved.bin", "--fix"]);

		expect(applied.status).toBe(0);
		expect(readFileSync(nextTarget)).toEqual(bytes);
		expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe(
			`# Binary\n\n\`${nextTarget}:12\`\n\n\`${nextTilde}\`\n`,
		);
		const result = JSON.parse(applied.stdout) as RenameMarkdownFilesResult;
		const binaryBackup = result.backups.find((backup) =>
			backup.startsWith(`${target}.`),
		);
		expect(binaryBackup).toBeDefined();
		expect(readFileSync(binaryBackup!)).toEqual(bytes);
	});

	it("Given a moved Markdown note When its folder changes Then outgoing plain references keep anchors, line suffixes and scope-relative bases", () => {
		const note = [
			"# Note",
			"",
			"Read ../plans/plan.md#Overview.",
			"`../data/results.json`",
			"```sh",
			"jact extract header ../plans/plan.md \"Overview\"",
			"```",
			"/goal plan:../plans/plan.md",
			"`../src/tool.ts:12`",
			"Scope path: data/results.json",
			"",
		].join("\n");
		writeTree({
			"docs/note.md": note,
			"plans/plan.md": "# Overview\n",
			"data/results.json": "{}\n",
			"src/tool.ts": "export const value = 1;\n",
			"index.md": "Read docs/note.md#Note.\n",
		});

		const applied = runBatch(["docs/note.md", "archive/deep/note.md", "--fix"]);

		expect(applied.status).toBe(0);
		expect(readFileSync(path.join(batchDir, "archive/deep/note.md"), "utf8")).toBe(
			note
				.replaceAll("../plans/", "../../plans/")
				.replaceAll("../data/", "../../data/")
				.replaceAll("../src/", "../../src/"),
		);
		expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe(
			"Read archive/deep/note.md#Note.\n",
		);
	});

	it.each(["", "/"])(
		"Given existing absolute directory paths ending in '%s' When a note moves Then preview and fix preserve their spelling",
		(slash) => {
			const directory = path.join(realpathSync(batchDir), "reference");
			const note = `# Note\n\n\`${directory}${slash}\`\n`;
			writeTree({ "docs/note.md": note, "reference/shared.txt": "shared\n" });
			const before = snapshot(batchDir, { includeBackups: true });

			const preview = runBatch(["docs/note.md", "archive/deep/note.md"]);

			expect(preview.status, preview.stderr).toBe(0);
			expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);

			const applied = runBatch(["docs/note.md", "archive/deep/note.md", "--fix"]);

			expect(applied.status, applied.stderr).toBe(0);
			expect(readFileSync(path.join(batchDir, "archive/deep/note.md"), "utf8")).toBe(note);
			expect(readFileSync(path.join(directory, "shared.txt"), "utf8")).toBe("shared\n");
		},
	);

	it("Given relative directory paths When a note moves Then note-relative paths rebase and scope-relative paths retain their base and slash", () => {
		writeTree({
			"docs/note.md": "# Note\n\n`../reference` and `../reference/`\n\n`reference/`\n\n`../archive/deep/`\n",
			"reference/shared.txt": "shared\n",
			"archive/deep/keep.txt": "keep\n",
		});
		const before = snapshot(batchDir, { includeBackups: true });

		const preview = runBatch(["docs/note.md", "archive/deep/note.md"]);

		expect(preview.status, preview.stderr).toBe(0);
		expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);

		const applied = runBatch(["docs/note.md", "archive/deep/note.md", "--fix"]);

		expect(applied.status, applied.stderr).toBe(0);
		expect(readFileSync(path.join(batchDir, "archive/deep/note.md"), "utf8")).toBe(
			"# Note\n\n`../../reference` and `../../reference/`\n\n`reference/`\n\n`./`\n",
		);
	});

	it("Given plain references to a moved directory and its empty descendant When previewed and fixed Then incoming and internal directory references follow", () => {
		const oldDirectory = path.join(realpathSync(batchDir), "notes");
		const nextDirectory = path.join(realpathSync(batchDir), "archive/deep");
		const index = `# Index\n\n\`./notes\` and \`notes/\`\n\n\`${oldDirectory}\` and \`${oldDirectory}/\`\n\n\`notes/empty/\`\n`;
		writeTree({
			"notes/one.md": "# One\n\n`./empty/`\n\n`../reference/`\n",
			"reference/shared.txt": "shared\n",
			"index.md": index,
		});
		mkdirSync(path.join(batchDir, "notes/empty"));
		const before = snapshot(batchDir, { includeBackups: true });

		const preview = runBatch(["notes", "archive/deep"]);

		expect(preview.status, preview.stderr).toBe(0);
		expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);

		const applied = runBatch(["notes", "archive/deep", "--fix"]);

		expect(applied.status, applied.stderr).toBe(0);
		expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe(
			`# Index\n\n\`./archive/deep\` and \`archive/deep/\`\n\n\`${nextDirectory}\` and \`${nextDirectory}/\`\n\n\`archive/deep/empty/\`\n`,
		);
		expect(readFileSync(path.join(nextDirectory, "one.md"), "utf8")).toBe(
			"# One\n\n`./empty/`\n\n`../../reference/`\n",
		);
		expect(readdirSync(path.join(nextDirectory, "empty"))).toEqual([]);
	});

	it.each([
		{
			name: "scope-relative single name",
			note: "notes/index.md",
			args: ["docs/guides", "guides"],
			noteAfter: "notes/index.md",
			directoryAfter: "guides",
			expected: "guides/",
		},
		{
			name: "note-relative single name",
			note: "index.md",
			args: ["index.md", "docs/index.md"],
			noteAfter: "docs/index.md",
			directoryAfter: "docs/guides",
			expected: "guides/",
		},
		{
			name: "note's own directory",
			note: "index.md",
			args: ["index.md", "docs/guides/index.md"],
			noteAfter: "docs/guides/index.md",
			directoryAfter: "docs/guides",
			expected: "./",
		},
		{
			name: "note's parent directory",
			note: "index.md",
			args: ["index.md", "docs/guides/nested/index.md"],
			noteAfter: "docs/guides/nested/index.md",
			directoryAfter: "docs/guides",
			expected: "../",
		},
	])(
		"Given a directory reference shortened to $name When previewed and fixed Then its target remains detectable",
		({ note, args, noteAfter, directoryAfter, expected }) => {
			writeTree({
				[note]: "# Index\n\n`docs/guides`\n",
				"docs/guides/keep.txt": "keep\n",
			});
			const before = snapshot(batchDir, { includeBackups: true });

			const preview = runBatch(args);

			expect(preview.status, preview.stderr).toBe(0);
			expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);

			const applied = runBatch([...args, "--fix"]);

			expect(applied.status, applied.stderr).toBe(0);
			expect(readFileSync(path.join(batchDir, noteAfter), "utf8")).toBe(
				`# Index\n\n\`${expected}\`\n`,
			);
			expect(
				readFileSync(path.join(batchDir, directoryAfter, "keep.txt"), "utf8"),
			).toBe("keep\n");
		},
	);

	it.each(["", "/"])(
		"Given ambiguous incoming directory references ending in '%s' When one candidate moves Then preview and fix refuse before writes",
		(slash) => {
			writeTree({
				"data/reference/a.txt": "scope\n",
				"docs/data/reference/b.txt": "note\n",
				"docs/note.md": `# Note\n\n\`data/reference${slash}\`\n`,
			});
			const before = snapshot(batchDir, { includeBackups: true });

			for (const extra of [[], ["--fix"]]) {
				const result = runBatch(["data/reference", "archive/reference", ...extra]);

				expect(result.status).toBe(1);
				expect(result.stderr).toContain("is ambiguous");
				expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);
			}
		},
	);

	it("Given a missing outgoing directory path When its note moves Then preview and fix refuse before writes", () => {
		writeTree({ "docs/note.md": "# Note\n\n`../missing/`\n" });
		const before = snapshot(batchDir, { includeBackups: true });

		for (const extra of [[], ["--fix"]]) {
			const result = runBatch(["docs/note.md", "archive/note.md", ...extra]);

			expect(result.status).toBe(1);
			expect(result.stderr).toContain("does not resolve");
			expect(result.stderr).toContain("../missing/");
			expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);
		}
	});

	it("Given Markdown and data sources When moved as one batch Then between-file plain references remain usable", () => {
		writeTree({
			"note.md": "# Note\n\n`./results.json:3`\n",
			"results.json": "{\"value\":3}\n",
			"index.md": "Read note.md#Note and `results.json`.\n",
		});

		const applied = runBatch(["note.md", "results.json", "archive/deep/", "--fix"]);

		expect(applied.status).toBe(0);
		expect(snapshot()).toEqual({
			"archive/": null,
			"archive/deep/": null,
			"archive/deep/note.md": "# Note\n\n`./results.json:3`\n",
			"archive/deep/results.json": "{\"value\":3}\n",
			"index.md": "Read archive/deep/note.md#Note and `archive/deep/results.json`.\n",
		});
	});

	it("Given a directory with Markdown and data When moved Then incoming and outgoing plain paths follow the whole tree", () => {
		writeTree({
			"notes/one.md": "# One\n\n`sub/results.json:7`\n\nRead ../ref/plan.md#Overview.\n",
			"notes/sub/results.json": "{}\n",
			"ref/plan.md": "# Overview\n",
			"index.md": "Read notes/one.md#One and `notes/sub/results.json`.\n",
		});

		const applied = runBatch(["notes", "archive/notes", "--fix"]);

		expect(applied.status).toBe(0);
		expect(readFileSync(path.join(batchDir, "archive/notes/one.md"), "utf8")).toBe(
			"# One\n\n`sub/results.json:7`\n\nRead ../../ref/plan.md#Overview.\n",
		);
		expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe(
			"Read archive/notes/one.md#One and `archive/notes/sub/results.json`.\n",
		);
		expect(readFileSync(path.join(batchDir, "archive/notes/sub/results.json"), "utf8"))
			.toBe("{}\n");
	});

	it("Given non-Markdown glob matches and ignored files When moved Then ignore rules apply and matching references follow", () => {
		writeTree({
			".gitignore": "src/ignored.ts\n",
			"src/tool.ts": "tool\n",
			"src/ignored.ts": "ignored\n",
			"index.md": "`src/tool.ts:12`\n",
		});

		const applied = runBatch(["src/*.ts", "archive", "--fix"]);

		expect(applied.status).toBe(0);
		expect(readFileSync(path.join(batchDir, "archive/tool.ts"), "utf8")).toBe("tool\n");
		expect(readFileSync(path.join(batchDir, "src/ignored.ts"), "utf8")).toBe("ignored\n");
		expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe("`archive/tool.ts:12`\n");
	});

	it("Given URLs, patterns and templates When a real target is renamed Then excluded text and unrelated broken paths stay unchanged", () => {
		const excluded = [
			"https://example.com/data/results.json",
			"`data/*.json`",
			"`data/${name}.json`",
			"`data/{name}.json`",
			"Unrelated missing path: missing/old.json",
			"",
		].join("\n");
		writeTree({
			"data/results.json": "{}\n",
			"index.md": `Read data/results.json.\n${excluded}`,
		});

		const applied = runBatch(["data/results.json", "output.json", "--fix"]);

		expect(applied.status).toBe(0);
		expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe(
			`Read data/output.json.\n${excluded}`,
		);
	});

	it("Given two exact targets for an incoming plain path When one moves Then the ambiguous plan is refused without changes", () => {
		writeTree({
			"data/results.json": "scope\n",
			"docs/data/results.json": "note\n",
			"docs/note.md": "Read data/results.json.\n",
		});
		const before = snapshot();

		const applied = runBatch(["data/results.json", "output.json", "--fix"]);

		expect(applied.status).toBe(1);
		expect(applied.stderr).toContain("is ambiguous");
		expect(applied.stderr).toContain("data/results.json");
		expect(snapshot()).toEqual(before);
	});

	it("Given a missing outgoing plain path When its Markdown note changes folders Then preview and apply refuse before writing", () => {
		writeTree({
			"docs/note.md": "# Note\n\n`../data/missing.json:12`\n",
		});
		const before = snapshot();

		for (const extra of [[], ["--fix"]]) {
			const result = runBatch(["docs/note.md", "archive/note.md", ...extra]);

			expect(result.status).toBe(1);
			expect(result.stderr).toContain("does not resolve");
			expect(result.stderr).toContain("../data/missing.json:12");
			expect(snapshot()).toEqual(before);
		}
	});

	it("Given an edited plain reference corrupted after a move When verification runs Then the move and note changes roll back", () => {
		writeTree({
			"data/results.json": "{}\n",
			"index.md": "`data/results.json:12`\n",
		});
		const before = snapshot();
		const fault = `
			import fs from "node:fs";
			import { syncBuiltinESMExports } from "node:module";
			import path from "node:path";
			const rename = fs.renameSync;
			fs.renameSync = (from, to) => {
				const result = rename(from, to);
				if (from === path.join(process.cwd(), "data/results.json")) {
					fs.writeFileSync(path.join(process.cwd(), "index.md"), "\`missing.json:12\`\\n");
				}
				return result;
			};
			syncBuiltinESMExports();
		`;

		const result = spawnSync(process.execPath, [
			"--import",
			`data:text/javascript,${encodeURIComponent(fault)}`,
			cliPath,
			"rename",
			"data/results.json",
			"output.json",
			"--scope",
			batchDir,
			"--fix",
		], { cwd: batchDir, encoding: "utf8" });

		expect(result.status).toBe(2);
		expect(result.stderr).toContain("Post-rename verification failed");
		expect(result.stderr).toContain("rolled back");
		expect(snapshot()).toEqual(before);
	});

	it.each<{
		name: string;
		args: string[];
		message: string;
		files?: Record<string, string>;
	}>([
		{
			name: "destination collides with an existing file",
			args: ["a.md", "sub/b.md", "dest"],
			message: "Destination already exists",
		},
		{
			name: "two sources map to the same destination",
			args: ["a.md", "sub/a.md", "new"],
			message: "map to the same destination",
		},
		{
			name: "a directory moves into itself",
			args: ["sub", "sub/inner"],
			message: "into itself",
		},
		{
			name: "a glob matches nothing",
			args: ["nothing/*.md", "dest"],
			message: "No files matched",
		},
		{
			name: "an image embed outside the move would break",
			args: ["sub", "elsewhere"],
			message: "image embeds",
		},
		{
			name: "a moved file has an unresolved outgoing link",
			args: ["a.md", "b.md", "archive"],
			message: "does not resolve",
			files: {
				"a.md": "# A\n\n[Missing](missing.md)\n",
				"b.md": "# B\n",
			},
		},
		{
			name: "a source is inside another directory source",
			args: ["sub", "sub/b.md", "archive"],
			message: "Sources overlap",
			files: {
				"sub/b.md": "# B\n",
			},
		},
		{
			name: "a destination is inside another directory being moved",
			args: ["a.md", "sub", "sub/new"],
			message: "inside a directory being moved",
			files: {
				"a.md": "# A\n",
				"sub/b.md": "# B\n",
			},
		},
		{
			name: "the destination equals the source",
			args: ["a.md", "a.md"],
			message: "destination is unchanged",
			files: {
				"a.md": "# A\n",
			},
		},
		{
			name: "a source in the batch is missing",
			args: ["a.md", "missing.md", "archive"],
			message: "Source file not found",
			files: {
				"a.md": "# A\n",
			},
		},
	])(
		"Given $name When fixing Then it refuses with exit 1 and changes nothing",
		({ args, message, files }) => {
			// Given
			writeTree(
				files ?? {
					"a.md": "# A\n\n[B](sub/b.md)\n",
					"pic.png": "PNG",
					"sub/a.md": "# Sub A\n",
					"sub/b.md": "# B\n\n[A](../a.md)\n",
					"sub/p.png": "PNG",
					"sub/inner/c.md": "# C\n",
					"dest/a.md": "# Existing\n",
					"embeds.md": "# Embeds\n\n![p](sub/p.png)\n",
				},
			);
			const before = snapshot(batchDir, { includeBackups: true });

			// When
			const result = runBatch([...args, "--fix"]);

			// Then
			expect(result.status).toBe(1);
			expect(result.stderr).toContain(message);
			expect(snapshot(batchDir, { includeBackups: true })).toEqual(before);
		},
	);

	it("Given failed directory cleanup during rollback When a later move fails Then edited documents are restored and foreign files survive", () => {
		writeTree({
			"a.md": "# A\n\n[Ref](ref/shared.md)\n",
			"b.md": "# B\n",
			"ref/shared.md": "# Shared\n",
			"index.md": "# Index\n\n[A](a.md)\n",
		});
		const fault = `
			import fs from "node:fs";
			import { syncBuiltinESMExports } from "node:module";
			import path from "node:path";
			const rename = fs.renameSync;
			fs.renameSync = (from, to) => {
				if (from === path.join(process.cwd(), "b.md")) {
					fs.writeFileSync(path.join(path.dirname(to), "foreign.txt"), "keep");
					throw new Error("Injected late move failure");
				}
				return rename(from, to);
			};
			syncBuiltinESMExports();
		`;

		const result = spawnSync(
			process.execPath,
			[
				"--import",
				`data:text/javascript,${encodeURIComponent(fault)}`,
				cliPath,
				"rename",
				"a.md",
				"b.md",
				"new/dir",
				"--scope",
				batchDir,
				"--fix",
				"--json",
			],
			{ cwd: batchDir, encoding: "utf8" },
		);

		expect(result.status).toBe(2);
		expect(result.stderr).toContain("rollback failed");
		expect(readFileSync(path.join(batchDir, "a.md"), "utf8")).toBe(
			"# A\n\n[Ref](ref/shared.md)\n",
		);
		expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe(
			"# Index\n\n[A](a.md)\n",
		);
		expect(readFileSync(path.join(batchDir, "b.md"), "utf8")).toBe("# B\n");
		expect(
			readFileSync(path.join(batchDir, "new/dir/foreign.txt"), "utf8"),
		).toBe("keep");
		expect(existsSync(path.join(batchDir, "new/dir/a.md"))).toBe(false);
	});

	it.each([false, true])(
		"Given ignored incoming notes When renamed with allow-gitignore=%s Then discovery respects ignore policy",
		(allowGitignore) => {
			const oldReference = "`../data/results.json:12`\n";
			writeTree({
				".gitignore": "ignored/\n",
				".jactignore": "excluded/\n",
				"data/results.json": "{}\n",
				"index.md": "`data/results.json`\n",
				"ignored/note.md": oldReference,
				"excluded/note.md": oldReference,
				"node_modules/note.md": oldReference,
			});

			const applied = runBatch([
				"data/results.json",
				"output.json",
				"--fix",
				...(allowGitignore ? ["--allow-gitignore"] : []),
			]);

			expect(applied.status).toBe(0);
			expect(readFileSync(path.join(batchDir, "index.md"), "utf8")).toBe(
				"`data/output.json`\n",
			);
			expect(readFileSync(path.join(batchDir, "ignored/note.md"), "utf8")).toBe(
				allowGitignore ? "`../data/output.json:12`\n" : oldReference,
			);
			for (const untouched of ["excluded/note.md", "node_modules/note.md"]) {
				expect(readFileSync(path.join(batchDir, untouched), "utf8")).toBe(
					oldReference,
				);
			}
		},
	);

	it.skipIf(process.getuid?.() === 0)(
		"Given a move that fails mid-commit When fixing Then every change rolls back and it exits 2",
		() => {
			// Given
			writeTree({
				"a.md": "# A\n\n[C](locked/sub/c.md)\n",
				"locked/sub/c.md": "# C\n\n[A](../../a.md)\n",
				"index.md": "# Index\n\n[A](a.md)\n\n[C](locked/sub/c.md)\n",
			});
			const before = snapshot();
			const locked = path.join(batchDir, "locked");
			chmodSync(locked, 0o555);

			try {
				// When
				const result = runBatch(["a.md", "locked/sub", "new/dir", "--fix"]);

				// Then
				expect(result.status).toBe(2);
				expect(result.stderr).toContain("rolled back");
				expect(snapshot()).toEqual(before);
			} finally {
				chmodSync(locked, 0o755);
			}
		},
	);
});

describe("rename Windows physical containment", () => {
	let root: string;
	let scope: string;
	let outside: string;
	let sourceFile: string;
	let destinationFile: string;
	let localNote: string;
	let outsideNote: string;
	let shortcut: string;
	let deps: RenameMarkdownFilesDeps;
	const sourceContent = '{"value":1}\n';
	let originalReference: string;

	beforeEach(() => {
		root = realpathSync(mkdtempSync(path.join(tmpdir(), "jact-win32-rename-")));
		scope = path.join(root, "scope");
		outside = path.join(root, "outside");
		mkdirSync(scope);
		mkdirSync(outside);
		sourceFile = path.join(scope, "source.json");
		destinationFile = path.join(scope, "archive", "result.json");
		localNote = path.join(scope, "a-local.md");
		outsideNote = path.join(outside, "note.md");
		shortcut = path.join(scope, "z-external.md");
		originalReference = `See ${sourceFile}.\n`;
		writeFileSync(sourceFile, sourceContent);
		writeFileSync(localNote, originalReference);
		writeFileSync(outsideNote, originalReference);
		symlinkSync(outsideNote, shortcut, "file");
		const fileCache = createFileCache();
		fileCache.buildCache(scope);
		deps = {
			fileCache,
			parsedDocuments: createParsedFileCache(createMarkdownParser(fileCache)),
		};
	});

	afterEach(() => {
		vi.restoreAllMocks();
		rmSync(root, { recursive: true, force: true });
	});

	function useWindowsRoots(windowsScope: string, windowsOutside: string): void {
		const nativeRelative = path.relative;
		const nativeAbsolute = path.isAbsolute;
		const windowsRelative = path.win32.relative;
		const windowsAbsolute = path.win32.isAbsolute;
		const roots = [
			[scope, windowsScope],
			[outside, windowsOutside],
		] as const;
		const project = (value: string): string => {
			for (const [nativeRoot, windowsRoot] of roots) {
				const relative = nativeRelative(nativeRoot, value);
				if (
					!nativeAbsolute(relative) &&
					relative !== ".." &&
					!relative.startsWith(`..${path.sep}`)
				) {
					return path.win32.join(windowsRoot, ...relative.split(path.sep));
				}
			}
			return value;
		};

		// Keep real filesystem I/O native, but calculate containment with Node's
		// Windows implementation. Absolute cross-root results stay unmodified.
		vi.spyOn(path, "relative").mockImplementation((from, to) => {
			const relative = windowsRelative(project(from), project(to));
			return windowsAbsolute(relative)
				? relative
				: relative.split(path.win32.sep).join(path.sep);
		});
		vi.spyOn(path, "isAbsolute").mockImplementation(windowsAbsolute);
	}

	function rename(fix: boolean, from = sourceFile, to = destinationFile) {
		return renameMarkdownFiles(
			deps,
			{ sources: [from], destination: to, batch: false },
			scope,
			{ fix },
		);
	}

	function expectUnchanged(): void {
		expect(readFileSync(sourceFile, "utf8")).toBe(sourceContent);
		expect(readFileSync(localNote, "utf8")).toBe(originalReference);
		expect(readFileSync(outsideNote, "utf8")).toBe(originalReference);
		expect(readlinkSync(shortcut)).toBe(outsideNote);
		expect(readdirSync(scope).sort()).toEqual([
			"a-local.md",
			"source.json",
			"z-external.md",
		]);
		expect(readdirSync(outside)).toEqual(["note.md"]);
	}

	it.each([
		{ kind: "different drives", scope: "C:\\scope", outside: "D:\\external" },
		{
			kind: "unrelated UNC roots",
			scope: "\\\\scope-server\\notes",
			outside: "\\\\outside-server\\notes",
		},
		{
			kind: "same-drive sibling prefix",
			scope: "C:\\scope",
			outside: "C:\\scope-other",
		},
	])(
		"Given an affected note across $kind When previewing or applying Then the consumer refuses before any writes",
		async (windows) => {
			useWindowsRoots(windows.scope, windows.outside);
			for (const fix of [false, true]) {
				await expect(rename(fix)).rejects.toThrow(RenameValidationError);
				expectUnchanged();
			}
		},
	);

	it.each(["C:\\scope", "\\\\scope-server\\notes"])(
		"Given a descendant of Windows scope %s When applying Then references update and unaffected external notes stay unchanged",
		async (windowsScope) => {
			const outsideContent = "# Outside\n\nNo moved reference.\n";
			writeFileSync(outsideNote, outsideContent);
			useWindowsRoots(windowsScope, "D:\\external");
			const preview = await rename(false);
			expect(preview.links).toBe(1);
			expect(readFileSync(sourceFile, "utf8")).toBe(sourceContent);
			expect(readFileSync(localNote, "utf8")).toBe(originalReference);
			expect(existsSync(path.join(scope, "archive"))).toBe(false);

			await rename(true);
			expect(existsSync(sourceFile)).toBe(false);
			expect(readFileSync(destinationFile, "utf8")).toBe(sourceContent);
			expect(readFileSync(localNote, "utf8")).toBe(
				`See ${destinationFile}.\n`,
			);
			expect(readFileSync(outsideNote, "utf8")).toBe(outsideContent);
			expect(readdirSync(outside)).toEqual(["note.md"]);
			expect(readlinkSync(shortcut)).toBe(outsideNote);
		},
	);

	it("Given a source equal to Windows scope When moved into itself Then containment passes and self-move validation refuses without writes", async () => {
		rmSync(shortcut);
		useWindowsRoots("C:\\scope", "D:\\external");
		await expect(rename(false, scope, path.join(scope, "nested"))).rejects.toThrow(
			"Cannot move a directory into itself",
		);
		expect(readFileSync(sourceFile, "utf8")).toBe(sourceContent);
		expect(readFileSync(localNote, "utf8")).toBe(originalReference);
		expect(readdirSync(scope).sort()).toEqual(["a-local.md", "source.json"]);
		expect(readdirSync(outside)).toEqual(["note.md"]);
	});

	it("Given a source at the Windows parent root When applying Then parent traversal refuses before any writes", async () => {
		useWindowsRoots("C:\\scope", "C:\\");
		await expect(
			rename(true, outside, path.join(scope, "imported")),
		).rejects.toThrow(RenameValidationError);
		expectUnchanged();
	});
});
