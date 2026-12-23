import {
  resolveResumeSettings,
  DEFAULT_RESUME_SETTINGS,
} from './resume-settings';

describe('shared resume settings', () => {
  it('forces responsibilitiesCount to zero', () => {
    const settings = resolveResumeSettings({
      ...DEFAULT_RESUME_SETTINGS,
      responsibilitiesCount: 5,
    });
    expect(settings.responsibilitiesCount).toBe(0);
  });

  it('clamps achievements between defaults and max bullets', () => {
    const settings = resolveResumeSettings({
      ...DEFAULT_RESUME_SETTINGS,
      achievementsCount: 99,
    });
    expect(settings.achievementsCount).toBe(6);
  });

  it('falls back to default achievements when set to zero', () => {
    const settings = resolveResumeSettings({
      ...DEFAULT_RESUME_SETTINGS,
      achievementsCount: 0,
    });
    expect(settings.achievementsCount).toBe(6);
  });
});
