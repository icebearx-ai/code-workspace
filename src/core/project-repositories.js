const { spawnSync } = require('node:child_process');
const { WorkspaceError } = require('./errors');

function validateRepository(value) {
  const fail = () => { throw new WorkspaceError('PROJECT_REPOSITORY_INVALID', 'Use an HTTPS/SSH repository address without passwords or tokens.'); };
  if (typeof value !== 'string' || !value || /[\s\u0000-\u001f]/.test(value)) fail();
  if (/^https:\/\//i.test(value) || /^ssh:\/\//i.test(value)) {
    let url; try { url = new URL(value); } catch { fail(); }
    if (!url.hostname || url.pathname === '/' || url.password || url.search || url.hash || (url.protocol === 'https:' && url.username)) fail();
  } else if (!/^(?:[A-Za-z0-9._-]+@)?[A-Za-z0-9][A-Za-z0-9.-]*:[^/\s][^\s]*$/.test(value) || /^[A-Za-z]:/.test(value) || value.includes('::')) fail();
  return value;
}
function repositoryIdentity(value) {
  validateRepository(value);
  if (value.includes('://')) {
    const url = new URL(value);
    return `${url.hostname.toLowerCase()}${url.port ? ':' + url.port : ''}/${url.pathname.replace(/^\/+/, '').replace(/\.git\/?$/, '').replace(/\/$/, '')}`;
  }
  const [, host, repo] = value.match(/^(?:[^@]+@)?([^:]+):(.+)$/);
  return `${host.toLowerCase()}/${repo.replace(/\.git\/?$/, '').replace(/\/$/, '')}`;
}
function readRemotes(location) {
  const run = (args) => {
    const result = spawnSync('git', ['-C', location, ...args], { encoding: 'utf8', timeout: 5000 });
    if (result.error || result.status !== 0) throw new WorkspaceError('PROJECT_REMOTE_INSPECTION_FAILED', `Cannot inspect Git remotes in ${location}.`);
    return result.stdout.trim();
  };
  return run(['remote']).split(/\r?\n/).filter(Boolean).map(name => ({ name, url: run(['remote', 'get-url', name]) }));
}
function selectRepository(location, options = {}) {
  if (options.repository !== undefined && options.remote !== undefined) throw new WorkspaceError('PROJECT_INPUT_MODE_CONFLICT', 'Use either --repository or --remote.');
  if (options.repository !== undefined) return validateRepository(options.repository);
  const remotes = readRemotes(location);
  if (options.remote !== undefined) {
    const remote = remotes.find(entry => entry.name === options.remote);
    if (!remote) throw new WorkspaceError('PROJECT_REMOTE_MISSING', `No remote named ${options.remote}.`);
    return validateRepository(remote.url);
  }
  if (remotes.length > 1) throw new WorkspaceError('PROJECT_REMOTE_AMBIGUOUS', 'Choose a repository with --remote or --repository.', { remotes: remotes.map(entry => entry.name) });
  return remotes.length ? validateRepository(remotes[0].url) : undefined;
}
function repositoryDiagnostics(project) {
  if (!project.repository) return [{ severity: 'warning', code: 'PROJECT_REPOSITORY_MISSING', message: `${project.name} has no shared repository; other members must bind a local copy.`, project: project.name }];
  if (!project.location) return [];
  try {
    if (readRemotes(project.location).some(remote => { try { return repositoryIdentity(remote.url) === repositoryIdentity(project.repository); } catch { return false; } })) return [];
  } catch { /* A binding is explicit; ordinary project validation reports inaccessible paths. */ }
  return [{ severity: 'warning', code: 'PROJECT_REPOSITORY_UNCONFIRMED', message: `The remotes of ${project.name} do not confirm its declared source; using the explicit local binding.`, project: project.name }];
}
module.exports = { validateRepository, repositoryIdentity, readRemotes, selectRepository, repositoryDiagnostics };
