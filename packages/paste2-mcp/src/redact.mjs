const SECRET_PATTERNS = [
  {
    name: 'private_key_block',
    regex: /-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----/g,
    replace: '[REDACTED_PRIVATE_KEY]'
  },
  {
    name: 'aws_access_key',
    regex: /\b(?:AKIA|ASIA)[0-9A-Z]{16}\b/g,
    replace: '[REDACTED_AWS_KEY]'
  },
  {
    name: 'github_token',
    regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{20,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b/g,
    replace: '[REDACTED_GITHUB_TOKEN]'
  },
  {
    name: 'anthropic_or_openai_key',
    regex: /\bsk-(?:ant-[A-Za-z0-9_-]{16,}|proj-[A-Za-z0-9_-]{20,}|[A-Za-z0-9]{20,})\b/g,
    replace: '[REDACTED_API_KEY]'
  },
  {
    name: 'slack_token',
    regex: /\bxox[baprs]-[A-Za-z0-9-]{10,}\b/g,
    replace: '[REDACTED_SLACK_TOKEN]'
  },
  {
    name: 'jwt',
    regex: /\beyJ[A-Za-z0-9_-]{10,}\.eyJ[A-Za-z0-9_-]{10,}\.[A-Za-z0-9_-]{10,}\b/g,
    replace: '[REDACTED_JWT]'
  },
  {
    name: 'bearer_header',
    regex: /(\bAuthorization\s*:\s*Bearer\s+)[^\s"'`]+/gi,
    replace: '$1[REDACTED_TOKEN]'
  },
  {
    name: 'url_credentials',
    regex: /\b([a-z][a-z0-9+.-]*:\/\/[^/\s:@]+:)([^/\s@]+)(@)/gi,
    replace: '$1[REDACTED]$3'
  },
  {
    name: 'env_secret_assignment',
    regex: /^(\s*(?:export\s+)?[A-Z0-9_]*(?:SECRET|TOKEN|PASSWORD|PASSWD|API_KEY|ACCESS_KEY|PRIVATE_KEY)[A-Z0-9_]*\s*=\s*)(["']?)(?!\[REDACTED)([^"'\s#]{6,})\2/gm,
    replace: '$1$2[REDACTED]$2'
  }
];

export function redactSecrets(input) {
  let output = String(input ?? '');
  let count = 0;
  for (const rule of SECRET_PATTERNS) {
    output = output.replace(rule.regex, (...args) => {
      count += 1;
      if (typeof rule.replace === 'function') return rule.replace(...args);
      return rule.replace.replace(/\$(\d+)/g, (_m, idx) => args[Number(idx)] ?? '');
    });
  }
  return { text: output, redactedCount: count };
}
