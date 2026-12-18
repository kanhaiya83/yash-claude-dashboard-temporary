import path from 'node:path';
import { config } from './config.js';

export const apiKeyFilePath = () => path.join(config.secretsDir, 'anthropic_api_key');

/** Environment used for every `claude` invocation made by the server (chat runs, login, status). */
export function claudeEnv(): NodeJS.ProcessEnv {

  if (config.inheritEnv) return { ...process.env, DISABLE_AUTOUPDATER: '1' };
  const keep = [
    'PATH', 'HOME', 'USER', 'LANG', 'LC_ALL', 'TZ', 'TMPDIR', 'CLAUDE_CONFIG_DIR',
    'HTTP_PROXY', 'HTTPS_PROXY', 'NO_PROXY', 'http_proxy', 'https_proxy', 'no_proxy',
    'SSL_CERT_FILE', 'NODE_EXTRA_CA_CERTS', ...config.passthroughEnv,
  ];
  const env: NodeJS.ProcessEnv = {};
  for (const k of keep) if (process.env[k] !== undefined) env[k] = process.env[k];
  env.DISABLE_AUTOUPDATER = '1';
  env.CLAUDE_CODE_SUBPROCESS_ENV_SCRUB = '1';
  env.NO_COLOR = '1';
  return env;
}
