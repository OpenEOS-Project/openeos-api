/*
 * Optionale Assistent-Variablen kommen aus docker-compose als `${VAR:-}`,
 * also als leerer String. Der muss wie "nicht gesetzt" durchgehen, sonst
 * startet die API nicht ("is not allowed to be empty").
 */
import { validationSchema } from './validation.schema';
import {
  createAiProvider,
  readAiConfig,
} from '../modules/ai/ai-provider.factory';
import { OPENAI_DEFAULT_MODELS } from '../modules/ai/providers/openai-compatible.provider';
import { ConfigService } from '@nestjs/config';

const EMPTY_AI_ENV = {
  JWT_SECRET: 'test-secret',
  OPENAI_BASE_URL: '',
  AI_MODEL_EXTRACT: '',
  AI_MODEL_CLASSIFY: '',
  AI_REASONING_EFFORT_EXTRACT: '',
  AI_REASONING_EFFORT_CLASSIFY: '',
  AI_MAX_IMAGES_PER_REQUEST: '',
};

function validate(env: Record<string, string>) {
  return validationSchema.validate(env, { allowUnknown: true }) as {
    error?: Error;
    value: Record<string, string>;
  };
}

function loadAiConfig(env: Record<string, string | undefined>) {
  const saved = { ...process.env };
  for (const key of [
    'OPENAI_BASE_URL',
    'AI_MODEL_EXTRACT',
    'AI_MODEL_CLASSIFY',
    'AI_REASONING_EFFORT_EXTRACT',
    'AI_REASONING_EFFORT_CLASSIFY',
    'AI_MAX_IMAGES_PER_REQUEST',
  ]) {
    delete process.env[key];
  }
  Object.assign(process.env, env);
  try {
    let ai: Record<string, unknown> | undefined;
    jest.isolateModules(() => {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require('./configuration') as {
        default: () => { ai: Record<string, unknown> };
      };
      ai = mod.default().ai;
    });
    return ai!;
  } finally {
    process.env = saved;
  }
}

describe('validationSchema: empty optional assistant variables', () => {
  it('accepts empty strings for OPENAI_BASE_URL and AI_MODEL_*', () => {
    const { error, value } = validate(EMPTY_AI_ENV);
    expect(error).toBeUndefined();
    expect(value.OPENAI_BASE_URL).toBe('');
    expect(value.AI_MODEL_EXTRACT).toBe('');
    expect(value.AI_MODEL_CLASSIFY).toBe('');
  });

  it('treats empty reasoning effort and image limit as not set', () => {
    const { error, value } = validate(EMPTY_AI_ENV);
    expect(error).toBeUndefined();
    expect(value.AI_REASONING_EFFORT_EXTRACT).toBe('');
    expect(value.AI_REASONING_EFFORT_CLASSIFY).toBe('');
    expect(value.AI_MAX_IMAGES_PER_REQUEST).toBe(0);
    const ai = loadAiConfig(EMPTY_AI_ENV);
    expect(ai.reasoningEffortExtract).toBe('');
    expect(ai.maxImagesPerRequest).toBe(0);
  });

  it('accepts the IONOS settings and rejects unknown effort values', () => {
    const ionos = {
      ...EMPTY_AI_ENV,
      AI_REASONING_EFFORT_EXTRACT: 'medium',
      AI_REASONING_EFFORT_CLASSIFY: 'none',
      AI_MAX_IMAGES_PER_REQUEST: '4',
    };
    const { error, value } = validate(ionos);
    expect(error).toBeUndefined();
    expect(value.AI_MAX_IMAGES_PER_REQUEST).toBe(4);
    const ai = loadAiConfig(ionos);
    expect(ai.reasoningEffortExtract).toBe('medium');
    expect(ai.reasoningEffortClassify).toBe('none');
    expect(ai.maxImagesPerRequest).toBe(4);
    for (const effort of ['none', 'low', 'medium', 'high', 'xhigh']) {
      expect(
        validate({ ...EMPTY_AI_ENV, AI_REASONING_EFFORT_EXTRACT: effort })
          .error,
      ).toBeUndefined();
    }
    expect(
      validate({ ...EMPTY_AI_ENV, AI_REASONING_EFFORT_CLASSIFY: 'turbo' })
        .error,
    ).toBeDefined();
    expect(
      validate({ ...EMPTY_AI_ENV, AI_MAX_IMAGES_PER_REQUEST: '-1' }).error,
    ).toBeDefined();
  });

  it('still rejects a non-URL base URL', () => {
    const { error } = validate({
      ...EMPTY_AI_ENV,
      OPENAI_BASE_URL: 'not a url',
    });
    expect(error).toBeDefined();
  });

  it('falls back to the defaults when the values are empty', () => {
    const ai = loadAiConfig(EMPTY_AI_ENV);
    expect(ai.openaiBaseUrl).toBe('https://api.openai.com/v1');
    expect(ai.modelExtract).toBe('');
    expect(ai.modelClassify).toBe('');

    const configService = {
      get: () => ({ ...ai, provider: 'openai', openaiApiKey: 'k' }),
    } as unknown as ConfigService;
    const provider = createAiProvider(readAiConfig(configService));
    expect(provider.name).toBe('openai');
    expect(provider.modelFor('extract')).toBe(OPENAI_DEFAULT_MODELS.extract);
    expect(provider.modelFor('classify')).toBe(OPENAI_DEFAULT_MODELS.classify);
  });
});

describe('validationSchema: abuse limits', () => {
  it('defaults to 5 organizations per user and 10 members per organization', () => {
    const { error, value } = validate({ JWT_SECRET: 'test-secret' });
    expect(error).toBeUndefined();
    expect(value.ORGANIZATIONS_PER_USER_LIMIT).toBe(5);
    expect(value.MEMBERS_PER_ORGANIZATION_LIMIT).toBe(10);
  });

  it('accepts 0 (unlimited) and rejects negative or fractional values', () => {
    expect(
      validate({
        JWT_SECRET: 'test-secret',
        ORGANIZATIONS_PER_USER_LIMIT: '0',
        MEMBERS_PER_ORGANIZATION_LIMIT: '0',
      }).error,
    ).toBeUndefined();
    expect(
      validate({
        JWT_SECRET: 'test-secret',
        ORGANIZATIONS_PER_USER_LIMIT: '-1',
      }).error,
    ).toBeDefined();
    expect(
      validate({
        JWT_SECRET: 'test-secret',
        MEMBERS_PER_ORGANIZATION_LIMIT: '2.5',
      }).error,
    ).toBeDefined();
  });
});

describe('validationSchema: ALLOW_CASH_WITHOUT_TSE', () => {
  const base = { JWT_SECRET: 'test-secret' };

  it('defaults to false', () => {
    const { error, value } = validate(base);
    expect(error).toBeUndefined();
    expect(value.ALLOW_CASH_WITHOUT_TSE).toBe(false);
  });

  it('is allowed on self-hosted installations', () => {
    const { error } = validate({
      ...base,
      DEPLOYMENT_MODE: 'selfhosted',
      ALLOW_CASH_WITHOUT_TSE: 'true',
    });
    expect(error).toBeUndefined();
  });

  it('refuses true on the hosted installation', () => {
    for (const mode of [undefined, 'saas']) {
      const { error } = validate({
        ...base,
        ...(mode ? { DEPLOYMENT_MODE: mode } : {}),
        ALLOW_CASH_WITHOUT_TSE: 'true',
      });
      expect(error?.message).toContain('DEPLOYMENT_MODE=selfhosted');
    }
    expect(
      validate({ ...base, ALLOW_CASH_WITHOUT_TSE: 'false' }).error,
    ).toBeUndefined();
  });
});
