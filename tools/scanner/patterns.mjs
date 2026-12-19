export const PATTERNS = [
  { type: "aws-access-key", regex: /AKIA[0-9A-Z]{16}/g, confidence: "high", notes: "AWS Access Key ID - rotate via AWS IAM Console" },
  { type: "github-token", regex: /\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{36,255}\b/g, confidence: "high", notes: "GitHub token - revoke in GitHub token settings" },
  { type: "github-pat", regex: /\bgithub_pat_[A-Za-z0-9_]{80,}\b/g, confidence: "high", notes: "GitHub fine-grained PAT - revoke in GitHub token settings" },
  { type: "slack-token", regex: /\bxox[abprs]-[A-Za-z0-9-]{10,}\b/g, confidence: "high", notes: "Slack token - revoke in Slack app settings" },
  { type: "stripe-key", regex: /\b(?:sk|rk|pk)_(?:live|test)_[A-Za-z0-9]{20,}\b/g, confidence: "high", notes: "Stripe API key - rotate in Stripe dashboard" },
  { type: "google-api-key", regex: /\bAIza[0-9A-Za-z_-]{35}\b/g, confidence: "high", notes: "Google API key - revoke in Google Cloud Console" },
  { type: "openai-key", regex: /\bsk-(?:proj-)?[A-Za-z0-9_-]{40,}\b/g, confidence: "high", notes: "OpenAI API key - revoke in OpenAI platform settings" },
  { type: "anthropic-key", regex: /\bsk-ant-(?:api|admin)\d*-[A-Za-z0-9_-]{80,}\b/g, confidence: "high", notes: "Anthropic API key - revoke in Anthropic console" },
  { type: "twilio-key", regex: /\b(?:SK|AC)[a-f0-9]{32}\b/g, confidence: "medium", notes: "Twilio API key or SID - rotate in Twilio console" },
  { type: "sendgrid-key", regex: /\bSG\.[A-Za-z0-9_-]{20,30}\.[A-Za-z0-9_-]{40,50}\b/g, confidence: "high", notes: "SendGrid API key - rotate in SendGrid settings" },
  { type: "mailgun-key", regex: /\bkey-[a-f0-9]{32}\b/g, confidence: "high", notes: "Mailgun API key - rotate in Mailgun settings" },
  { type: "digitalocean-token", regex: /\bdop_v1_[a-f0-9]{64}\b/g, confidence: "high", notes: "DigitalOcean PAT - revoke in DigitalOcean settings" },
  { type: "aws-secret-key", regex: /aws[^\n]{0,30}?(?:secret|sk)[^\n]{0,10}?['"=:`\s]+([A-Za-z0-9/+=]{40})\b/gi, confidence: "high", notes: "AWS secret access key (contextual)" },
  { type: "private-key", regex: /-----BEGIN (?:(?:RSA|EC|OPENSSH|PGP|DSA) )?PRIVATE KEY-----/g, confidence: "high", notes: "Private key - rotate and regenerate key pair" },
  { type: "generic-secret", regex: /(?:api_key|apikey|api-key|token|secret|password|passwd|auth|bearer)\s*[=:]\s*['"]?([^\s'"]{8,})/gi, confidence: "medium", notes: "Generic secret pattern - verify if real credential" },
];

export const EXTRA_PATTERNS = [
  { type: "bearer-token", regex: /authorization\s*[:=]\s*bearer\s+([A-Za-z0-9-_.]{20,})/gi, confidence: "high", notes: "Bearer token in Authorization header" },
  { type: "jwt", regex: /\beyJ[\w-]+\.[\w-]+\.[\w-]+\b/g, confidence: "medium", notes: "JWT token-like string" },
  { type: "basic-auth", regex: /authorization\s*[:=]\s*basic\s+([A-Za-z0-9+/=]{12,})/gi, confidence: "medium", notes: "Basic auth credential in header" },
  { type: "header-api-key", regex: /(?:x-api-key|x-api-token|x-auth-token|api-key|api-token)\s*[:=]\s*['"]?([A-Za-z0-9-_]{12,})/gi, confidence: "medium", notes: "API key in header assignment" },
  { type: "url-api-key", regex: /[?&](?:api_key|apikey|access_token|token)=([A-Za-z0-9-_]{16,})/gi, confidence: "medium", notes: "Token embedded in URL query string" },
];

export const TARGET_EXTENSIONS = new Set([
  ".txt", ".md", ".json", ".yml", ".yaml", ".toml", ".ini", ".conf", ".env",
  ".sh", ".zsh", ".bash", ".py", ".js", ".mjs", ".cjs", ".ts", ".tsx", ".go",
  ".rb", ".java", ".swift", ".kt", ".php", ".rs", ".c", ".cpp", ".h", ".cs",
  ".xml", ".sql",
]);

export const TARGET_FILES = [
  ".env", ".env.*", ".npmrc", ".pypirc", ".netrc",
  "config.*", "settings.*", "credentials.*",
  ".bash_history", ".zsh_history", ".bashrc", ".zshrc",
];

export const DEFAULT_EXCLUSIONS = [
  "**/node_modules/**", "**/.git/**", "**/package-lock.json", "**/yarn.lock",
  "**/pnpm-lock.yaml", "**/Cargo.lock", "**/Gemfile.lock", "**/poetry.lock",
  "**/composer.lock", "**/go.sum", "**/dist/**", "**/build/**", "**/out/**",
  "**/.next/**", "**/.turbo/**", "**/.venv/**", "**/venv/**", "**/__pycache__/**",
  "**/.cache/**", "**/coverage/**", "**/.npm/**", "**/.Trash/**",
  "**/Pictures/**", "**/Movies/**", "**/Music/**", "**/Library/**",
];
