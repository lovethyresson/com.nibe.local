import {test, TestContext} from 'node:test';
import assert from 'node:assert/strict';
import {execFileSync, spawnSync} from 'node:child_process';
import {mkdirSync, mkdtempSync, readFileSync, rmSync, symlinkSync, unlinkSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join, resolve} from 'node:path';

const script = resolve('dev/workspace.mjs');

function fixture(t: TestContext) {
    const dir = mkdtempSync(join(tmpdir(), 'workspace test '));
    t.after(() => rmSync(dir, {recursive: true, force: true}));
    const root = join(dir, 'main checkout');
    mkdirSync(root);
    const env = {...process.env};
    for (const key of Object.keys(env)) if (key.startsWith('GIT_')) delete env[key];
    env.GIT_CONFIG_GLOBAL = '/dev/null';
    env.GIT_CONFIG_NOSYSTEM = '1';
    const git = (...args: string[]) => execFileSync('git', args, {cwd: root, env, encoding: 'utf8'}).trim();
    git('init', '-q', '-b', 'main');
    git('config', 'user.name', 'Test');
    git('config', 'user.email', 'test@example.invalid');
    const write = (name: string, value: string) => writeFileSync(join(root, name), value);
    mkdirSync(join(root, 'docs'));
    mkdirSync(join(root, '.homeycompose'));
    write('docs/decisions.md', '# Decisions');
    write('CLAUDE.md', 'Shared');
    symlinkSync('CLAUDE.md', join(root, 'AGENTS.md'));
    write('.gitignore', '/STATUS.md\n');
    write('.homeyignore', '/STATUS.md\n/dev/\n');
    for (const name of ['app.json', '.homeycompose/app.json', 'package.json']) write(name, '{"version":"1.0.0"}');
    git('add', 'CLAUDE.md', 'AGENTS.md', 'docs', '.homeycompose', 'package.json', 'app.json', '.gitignore', '.homeyignore');
    git('commit', '-qm', 'Initial');
    const sha = git('rev-parse', 'HEAD');
    const run = (command: string, cwd = root, exit = 0) => {
        const result = spawnSync(process.execPath, [script, command, '--json'], {cwd, env, encoding: 'utf8'});
        assert.equal(result.status, exit, result.stderr + result.stdout);
        return JSON.parse(result.stdout);
    };
    return {root, dir, git, write, sha, run};
}

test('context separates current, main, cached, installed and qualification revisions without modifying either checkout', t => {
    const {dir, root, git, write, sha, run} = fixture(t);
    const linked = join(dir, 'second checkout');
    git('worktree', 'add', '-q', '-b', 'codex/test', linked);
    git('-C', linked, 'commit', '-qm', 'Instructions', '--allow-empty');
    const tip = git('-C', linked, 'rev-parse', 'HEAD');
    git('update-ref', 'refs/remotes/origin/main', tip);
    write('STATUS.md', [
        '## Running on Homey: do not disturb',
        '- **Autopilot trial, build `abcdef0`**',
        '## Active work',
        '| `codex/test` (' + tip.slice(0, 7) + ') | Codex | supersedes the plan | PRIVATE | |',
        '| `main` checkout | Claude | foundation snapshot 1234567 | | |',
        '| Local S/F endurance | Codex | PRIVATE | | |',
        '| `PRIVATE FIELD` | Claude | | | |',
    ].join('\n'));
    writeFileSync(join(linked, 'STATUS.md'), 'Wrong notes');
    write('PRIVATE', 'untracked');
    write('CLAUDE.md', 'unstaged');
    const index = join(root, '.git', 'index');
    const before = readFileSync(index);
    const report = run('context', linked);
    assert.deepEqual(readFileSync(index), before);
    assert.equal(report.current.sha, tip);
    assert.equal(report.current.changes, 0);
    assert.equal(report.main.sha, sha);
    assert.equal(report.main.changes, 2);
    assert.equal(report.main.behind, 1);
    assert.equal(report.originMain.sha, tip);
    assert.equal(report.notes.installed, 'abcdef0');
    assert.equal(report.notes.protectedTrial, true);
    assert.equal(report.notes.foundation, '1234567');
    assert.equal(report.notes.enduranceLine, 6);
    assert.equal(report.notes.branches[0].owner, 'Codex');
    assert.equal(report.notes.branches[1].owner, 'Claude');
    assert.match(report.warnings.join('\n'), /STATUS.md:4.*plan/);
    assert.doesNotMatch(JSON.stringify(report), /PRIVATE|Wrong notes|workspace test/);
    const text = execFileSync(process.execPath, [script, 'context'], {cwd: linked, encoding: 'utf8'});
    assert.match(text, /abcdef0.*DO NOT DISTURB/);
    assert.doesNotMatch(text, /PRIVATE|Wrong notes|workspace test/);
    assert.deepEqual(run('doctor', linked).errors, []);
});

test('a fresh clone works offline, including detached HEAD, with unknown trial state', t => {
    const {git, run} = fixture(t);
    git('checkout', '-q', '--detach');
    const report = run('doctor');
    assert.equal(report.current.branch, '(detached)');
    assert.equal(report.originMain, null);
    assert.equal(report.notes.installed, null);
    assert.equal(report.notes.protectedTrial, null);
    assert.match(report.warnings.join('\n'), /STATUS.md missing/);
    assert.deepEqual(report.errors, []);
});

test('doctor warns on stale and conflicting handoffs without guessing an installed build', t => {
    const {write, run} = fixture(t);
    write('STATUS.md', [
        '## Running on Homey: do not disturb',
        '- **Autopilot trial, build `abcdef0`**',
        '| Homey trial 1111111 | Codex | | | |',
        '| `main` (0000000) | Claude | supersedes docs/decisions.md | | |',
        '| `main` | Codex | | | |',
    ].join('\n'));
    const report = run('doctor');
    assert.equal(report.notes.installed, null);
    const warnings = report.warnings.join('\n');
    for (const problem of ['Conflicting revisions', 'Duplicate assignment', 'local branch tip', 'docs/decisions.md']) {
        assert.ok(warnings.includes(problem), warnings);
    }
});

test('doctor fails on broken shared instructions, inconsistent versions and unsafe private files', t => {
    const {root, write, git, run} = fixture(t);
    unlinkSync(join(root, 'AGENTS.md'));
    write('AGENTS.md', 'Shared');
    write('CLAUDE.md', 'å'.repeat(17000));
    write('app.json', '{"version":"1.0.1"}');
    write('.homeyignore', '/dev/\n');
    write('STATUS.md', '| Homey trial abcdeff | Codex | PRIVATE | | |');
    git('add', '-f', 'STATUS.md');
    const errors = run('doctor', root, 1).errors.join('\n');
    for (const problem of ['symlink', 'instruction limit', 'versions', 'untracked', '.homeyignore']) {
        assert.ok(errors.includes(problem), errors);
    }
    const report = run('context');
    assert.equal(report.errors.length, 5);
    assert.equal(report.notes.installed, null);
});
