// Startup tools must work before npm ci. Only read local Git and project files.
import {spawnSync} from 'node:child_process';
import {existsSync, lstatSync, readFileSync, readlinkSync} from 'node:fs';
import {dirname, join} from 'node:path';

const [command, ...args] = process.argv.slice(2);
if (!['context', 'doctor'].includes(command) || (args.length && args.join(' ') !== '--json')) {
    console.error('Usage: node dev/workspace.mjs <context|doctor> [--json]');
    process.exit(2);
}

function git(cwd, ...args) {
    const result = spawnSync('git', args, {
        cwd, encoding: 'utf8',
        env: {...process.env, GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1'},
    });
    return result.status === 0 ? result.stdout.trimEnd() : null;
}

function read(path) {
    try { return readFileSync(path, 'utf8'); } catch { return null; }
}

function version(json) {
    try {
        const value = JSON.parse(json).version;
        return typeof value === 'string' ? value : null;
    } catch { return null; }
}

function sharedInstructions(root) {
    try {
        return readlinkSync(join(root, 'AGENTS.md')) === 'CLAUDE.md' && existsSync(join(root, 'CLAUDE.md'));
    } catch { return false; }
}

// Extract only known fields. Never render private prose, paths or household data.
// Missing or conflicting notes are not evidence that the trial has ended.
function handoff(notes, warn) {
    const branches = [];
    const builds = new Set();
    const snapshots = new Set();
    let protectedTrial = null; // No heading means unknown.
    let enduranceLine = null;
    const lines = notes?.split(/\r?\n/) ?? [];
    for (const [index, line] of lines.entries()) {
        const source = `STATUS.md:${index + 1}`;
        if (/^## Running .*Homey.*do not disturb/i.test(line)) protectedTrial = true;
        const build = line.match(/\btrial, build `([a-f0-9]{7,40})`/i) ?? line.match(/^\| Homey trial ([a-f0-9]{7,40})\b/i);
        if (build) builds.add(build[1]);
        const snapshot = line.match(/\bfoundation snapshot `?([a-f0-9]{7,40})\b/i);
        if (snapshot) snapshots.add(snapshot[1]);
        if (/^\| Local .*endurance/i.test(line)) enduranceLine = index + 1;
        const row = line.match(/^\|\s*`([^`]+)`(?:\s+\(([a-f0-9]{7,40})\))?[^|]*\|\s*(Claude|Codex)\s*\|/);
        if (row) branches.push({branch: row[1], recorded: row[2], owner: row[3], line: index + 1});
        if (/\bsupersedes\b/i.test(line)) {
            const topic = line.includes('docs/decisions.md') ? 'docs/decisions.md' : /\bplan\b/i.test(line) ? 'the plan' : 'older guidance';
            warn(`${source} supersedes part of ${topic}. Reconcile before relying on it.`);
        }
    }
    if (!notes?.trim()) warn('Main STATUS.md missing or unreadable. Confirm ownership and trial state separately.');
    else if (!branches.length) warn('No branch owners recognized in STATUS.md. Check the handoff format.');
    if (builds.size > 1 || snapshots.size > 1) warn('Conflicting revisions in STATUS.md. Check the handoff before use.');
    if (protectedTrial && builds.size !== 1) warn('Protected trial has no unambiguous installed build.');
    return {
        protectedTrial, installed: builds.size === 1 ? [...builds][0] : null,
        foundation: snapshots.size === 1 ? [...snapshots][0] : null, enduranceLine, branches,
    };
}

function inspect(root) {
    const warnings = [];
    const errors = [];
    const warn = message => warnings.push(message);
    const common = git(root, 'rev-parse', '--path-format=absolute', '--git-common-dir');
    if (!common) throw new Error('Cannot locate the shared Git directory.');
    const primary = dirname(common);
    const local = (...args) => git(root, ...args);
    const file = name => read(join(root, name));
    const status = join(primary, 'STATUS.md');
    for (const dir of new Set([root, primary])) {
        if (git(dir, 'ls-files', '--', 'STATUS.md') !== '') errors.push('Check Git index. Private STATUS.md must be untracked.');
        if (git(dir, 'check-ignore', '--quiet', '--no-index', 'STATUS.md') !== '') errors.push('Ignore /STATUS.md before keeping private notes.');
    }
    // Never print fields from an accidentally committed file, even in a failing CI job.
    const safeNotes = !errors.length && lstatSync(status, {throwIfNoEntry: false})?.isFile();
    const notes = handoff(safeNotes ? read(status) : null, warn);
    const listing = local('worktree', 'list', '--porcelain', '-z');
    if (!listing) throw new Error('Cannot list Git worktrees.');
    const trees = new Map();
    for (const entry of listing.split('\0\0')) {
        const [path, head, branch] = entry.split('\0');
        if (branch?.startsWith('branch refs/heads/')) {
            trees.set(branch.slice('branch refs/heads/'.length), {path: path.slice(9), sha: head.slice(5)});
        }
    }
    const ref = name => local('rev-parse', '--verify', '--quiet', name);
    const remote = ref('refs/remotes/origin/main');
    if (!remote) warn('No cached origin/main. Fetch separately if this clone has an origin.');
    function revision(sha) {
        if (!sha) return null;
        return {sha, version: version(local('show', `${sha}:package.json`))};
    }
    function checkout(branch, sha, path) {
        if (!sha) return null;
        const changes = path ? git(path, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--no-renames') : null;
        if (path && changes === null) errors.push(`Cannot inspect changes on ${branch}.`);
        const counts = remote && local('rev-list', '--left-right', '--count', `${sha}...${remote}`);
        const [ahead, behind] = counts ? counts.split(/\s+/).map(Number) : [null, null];
        if (behind) warn(`${branch} is ${behind} commit(s) behind cached origin/main. Review before integrating.`);
        return {branch, ...revision(sha), changes: changes === null ? null : changes.split('\0').length - 1, ahead, behind};
    }
    const branch = local('symbolic-ref', '--short', '-q', 'HEAD') || '(detached)';
    const current = checkout(branch, ref('HEAD'), root);
    if (!current) throw new Error('No current commit. Check the repository and HEAD.');
    const main = branch === 'main' ? current : checkout('main', ref('refs/heads/main'), trees.get('main')?.path);
    if (!main) warn('No local main branch.');
    if (main?.changes) warn(`main has ${main.changes} changed files. Preserve existing work.`);
    const assignments = new Set();
    for (const row of notes.branches) {
        const tree = trees.get(row.branch);
        // Match exact local refs only. A table label can also be private free text.
        const sha = tree?.sha ?? local('show-ref', '--verify', '--hash', `refs/heads/${row.branch}`);
        row.tip = sha;
        if (assignments.has(row.branch)) warn(`Duplicate assignment at STATUS.md:${row.line}. Check branch ownership.`);
        assignments.add(row.branch);
        if (!sha) {
            warn(`STATUS.md:${row.line} refers to a branch absent from this clone.`);
            row.branch = null;
        } else if (row.recorded && !sha.startsWith(row.recorded)) {
            warn(`STATUS.md:${row.line} differs from the local branch tip.`);
        }
        if (tree && tree.path !== root && !sharedInstructions(tree.path)) {
            warn(`${row.branch} lacks the shared AGENTS.md link. Check instructions before switching.`);
        }
    }

    if (!sharedInstructions(root) || !file('CLAUDE.md')?.trim()) errors.push('Restore CLAUDE.md and the AGENTS.md symlink to it.');
    const limit = file('.codex/config.toml')?.match(/^project_doc_max_bytes\s*=\s*(\d+)/m)?.[1];
    if (Buffer.byteLength(file('CLAUDE.md') ?? '') > Number(limit ?? 32768)) errors.push('CLAUDE.md exceeds the Codex instruction limit.');
    if (!file('docs/decisions.md')) errors.push('Restore docs/decisions.md for both agents.');
    const manifests = ['package.json', '.homeycompose/app.json', 'app.json'].map(name => version(file(name)));
    if (manifests.some(v => !v) || new Set(manifests).size !== 1) {
        errors.push('Check package.json, .homeycompose/app.json and generated app.json versions. Rebuild from Compose.');
    }
    const ignore = file('.homeyignore')?.split(/\r?\n/);
    for (const rule of ['/STATUS.md', '/dev/']) {
        if (!ignore?.includes(rule)) errors.push(`Restore ${rule} in .homeyignore before packaging.`);
    }
    return {current, main, originMain: revision(remote), notes, warnings, errors};
}

function render(report) {
    const {current, main, originMain, notes, warnings, errors} = report;
    const lines = [`Nibe Live · ${command} · local Git and private handoff only`];
    function describe(label, item) {
        if (!item) return lines.push(`${label}  unknown`);
        const fields = [label, item.sha.slice(0, 7), item.version && 'v' + item.version];
        if (item.changes != null) fields.push(item.changes ? `${item.changes} changed` : 'clean');
        if (item.ahead != null) fields.push(`+${item.ahead}/-${item.behind} vs origin/main`);
        lines.push(fields.filter(Boolean).join('  '));
    }
    describe('Here  ' + current.branch, current);
    if (current.branch !== 'main') describe('Local main', main);
    describe('Cached origin/main', originMain);
    lines.push('', 'Recorded in main STATUS.md · no live verification',
        `Installed trial  ${notes.installed ?? 'unknown'}${notes.protectedTrial ? ' · DO NOT DISTURB' : ''}`,
        `Foundation snapshot  ${notes.foundation ?? 'unknown'}`);
    if (notes.enduranceLine) lines.push(`Endurance results  see STATUS.md:${notes.enduranceLine}`);
    lines.push('Preserve trial jobs. Get explicit approval for each install, restart, pump write, push or publication.');
    if (command === 'context') {
        lines.push('', 'Assignments · local tips');
        for (const row of notes.branches) {
            lines.push(`${row.owner}  ${row.branch ?? '(unresolved)'}  ${row.tip?.slice(0, 7) ?? 'unknown'}  STATUS.md:${row.line}`);
        }
        lines.push('Read STATUS.md and docs/decisions.md. Search memory for newer decisions.');
    }
    lines.push('', ...errors.map(s => 'ERROR  ' + s), ...warnings.map(s => 'WARN   ' + s));
    if (command === 'doctor') lines.push(`${errors.length} errors, ${warnings.length} warnings`);
    return lines.join('\n');
}

try {
    const root = git(process.cwd(), 'rev-parse', '--show-toplevel');
    if (!root) throw new Error('Run inside a Nibe Live Git checkout.');
    const report = inspect(root);
    console.log(args.length ? JSON.stringify(report, null, 2) : render(report));
    if (command === 'doctor' && report.errors.length) process.exitCode = 1;
} catch (error) {
    console.error(error.message);
    process.exitCode = 2;
}
