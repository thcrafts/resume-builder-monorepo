export const EEO_PATTERN =
  /\b(gender|sex\b|hispanic|latino|latina|latine|race|racial|ethnicity|ethnic|transgender|veteran|armed forces|disability|disabled|chronic condition|lgbt|pronoun|sexual orientation|demographic|equal employment|eeo|eeoc|decline to self[- ]identif|protected veteran|voluntary self|your age|age range|g[êe]nero|ra[çc]a|etnia|orienta[çc][ãa]o sexual|defici[êe]ncia|neurodiver|raza|discapacidad|orientaci[óo]n sexual)/i;

export const CAPTCHA_PATTERN =
  /\b(captcha|recaptcha|hcaptcha|turnstile|i am not a robot|human check)\b/i;

export const SKIP_LEGAL_PATTERN =
  /\b(terms of (use|service)|privacy (policy|notice)|candidate privacy|i agree|i have read|i consent|i acknowledge|i certify|i attest|i confirm|by submitting|by checking|please double-check|eu concordo|ao marcar|acepto|al marcar)/i;

export const SALARY_PATTERN =
  /\b(salary|compensation|desired pay|expected pay|pay expectation|wage|base pay|pretens[ãa]o salarial|sal[áa]rio|salarial|expectativa salarial)/i;

export const SSN_PATTERN =
  /\b(ssn|social security|national insurance|passport number|driver'?s license|cpf|rg\b|dni|nif|curp)/i;

export const SUBMIT_TEXT =
  /^(submit( application| my application)?|apply( now)?|send application|finish application)$/i;

export const NEXT_TEXT =
  /^(next( step)?|continue|save and continue|save & continue)$/i;
