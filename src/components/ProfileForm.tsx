import { useState } from 'react'
import { Plus, Trash2, UserRound, X } from 'lucide-react'
import { MAX_PROFILE_SKILLS, SKILL_OPTIONS, isProfileFilled, sanitizeSkills } from '../match'
import { budgetName, regionName, skillName, useLang } from '../i18n'
import type { ModePreference, Profile, ProfileBudget, ProfileRegion, RiskPreference } from '../match'

// Profile form: auto-saves to localStorage via the parent on every change.
// Nothing here is uploaded; the parent shows the privacy note.
export default function ProfileForm({ profile, onChange, onClear }: {
  profile: Profile
  onChange: (profile: Profile) => void
  onClear: () => void
}) {
  const [customSkill, setCustomSkill] = useState('')
  const { lang, t } = useLang()
  const toggleSkill = (skill: string) => {
    const has = profile.skills.includes(skill)
    onChange({
      ...profile,
      skills: has ? profile.skills.filter(item => item !== skill)
        : sanitizeSkills([...profile.skills, skill]),
    })
  }
  const addCustomSkill = () => {
    const skill = customSkill.trim()
    if (!skill) return
    onChange({ ...profile, skills: sanitizeSkills([...profile.skills, skill]) })
    setCustomSkill('')
  }
  const customSkills = profile.skills.filter(skill => !SKILL_OPTIONS.includes(skill))

  return <section className="profile-form" aria-label={t('profile.aria')}>
    <div className="profile-form-head">
      <h2><UserRound size={19} />{t('profile.title')}</h2>
      {isProfileFilled(profile) && <button className="text-button danger" onClick={onClear}><Trash2 size={14} />{t('profile.clear')}</button>}
    </div>
    <p className="profile-note">{t('profile.note')}{t('match.disclaimer')}</p>

    <fieldset className="profile-group">
      <legend>{t('profile.skillsLegend', { max: MAX_PROFILE_SKILLS })}</legend>
      <div className="skill-chips">
        {SKILL_OPTIONS.map(skill => <button
          key={skill} type="button" aria-pressed={profile.skills.includes(skill)}
          className={`skill-chip ${profile.skills.includes(skill) ? 'selected' : ''}`}
          onClick={() => toggleSkill(skill)}
        >{skillName(skill, lang)}</button>)}
        {customSkills.map(skill => <button
          key={skill} type="button" aria-pressed="true" className="skill-chip selected custom"
          aria-label={t('profile.removeSkill', { skill })} onClick={() => toggleSkill(skill)}
        >{skill}<X size={12} /></button>)}
      </div>
      <div className="custom-skill-row">
        <input
          type="text" value={customSkill} maxLength={24} aria-label={t('profile.customAria')}
          placeholder={t('profile.customPlaceholder')}
          onChange={event => setCustomSkill(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addCustomSkill() } }}
        />
        <button type="button" className="secondary-button" onClick={addCustomSkill}><Plus size={14} />{t('profile.add')}</button>
      </div>
    </fieldset>

    <div className="profile-grid">
      <label className="profile-field"><span>{t('profile.region')}</span>
        <select aria-label={t('profile.region')} value={profile.region}
          onChange={event => onChange({ ...profile, region: event.target.value as ProfileRegion })}>
          <option value="">{t('profile.unfilled')}</option>
          <option value="CN">{regionName('CN', lang)}</option>
          <option value="NA">{regionName('NA', lang)}</option>
          <option value="EU">{regionName('EU', lang)}</option>
          <option value="APAC">{regionName('APAC', lang)}</option>
          <option value="LATAM">{regionName('LATAM', lang)}</option>
          <option value="MENA">{regionName('MENA', lang)}</option>
        </select>
      </label>
      <label className="profile-field"><span>{t('profile.budget')}</span>
        <select aria-label={t('profile.budget')} value={profile.budget}
          onChange={event => onChange({ ...profile, budget: event.target.value as ProfileBudget })}>
          <option value="">{t('profile.unfilled')}</option>
          <option value="zero">{budgetName('zero', lang)}</option>
          <option value="low">{budgetName('low', lang)}</option>
          <option value="medium">{budgetName('medium', lang)}</option>
          <option value="high">{budgetName('high', lang)}</option>
        </select>
      </label>
      <label className="profile-field"><span>{t('profile.hours')}</span>
        <input type="number" inputMode="numeric" min="0" max="80" aria-label={t('profile.hours')}
          placeholder={t('profile.hoursPlaceholder')} value={profile.weeklyHours ?? ''}
          onChange={event => {
            const value = event.target.value === '' ? null : Number(event.target.value)
            onChange({ ...profile, weeklyHours: value !== null && Number.isFinite(value) && value > 0 ? Math.min(80, value) : null })
          }} />
      </label>
      <label className="profile-field"><span>{t('profile.mode')}</span>
        <select aria-label={t('profile.modeAria')} value={profile.modePreference}
          onChange={event => onChange({ ...profile, modePreference: event.target.value as ModePreference })}>
          <option value="any">{t('profile.modeAny')}</option>
          <option value="online">{t('profile.modeOnline')}</option>
          <option value="offline">{t('profile.modeOffline')}</option>
        </select>
      </label>
      <label className="profile-field"><span>{t('profile.risk')}</span>
        <select aria-label={t('profile.risk')} value={profile.riskPreference}
          onChange={event => onChange({ ...profile, riskPreference: event.target.value as RiskPreference })}>
          <option value="">{t('profile.unfilled')}</option>
          <option value="low">{t('profile.riskLow')}</option>
          <option value="medium">{t('profile.riskMedium')}</option>
          <option value="high">{t('profile.riskHigh')}</option>
        </select>
      </label>
    </div>
    <p className="profile-saved-note" role="status">{isProfileFilled(profile) ? t('profile.savedNote') : t('profile.emptyNote')}</p>
  </section>
}
