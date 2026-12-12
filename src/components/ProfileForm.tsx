import { useState } from 'react'
import { Plus, Trash2, UserRound, X } from 'lucide-react'
import { MATCH_DISCLAIMER, MAX_PROFILE_SKILLS, SKILL_OPTIONS, isProfileFilled, sanitizeSkills } from '../match'
import type { ModePreference, Profile, ProfileBudget, ProfileRegion, RiskPreference } from '../match'

// Profile form: auto-saves to localStorage via the parent on every change.
// Nothing here is uploaded; the parent shows the privacy note.
export default function ProfileForm({ profile, onChange, onClear }: {
  profile: Profile
  onChange: (profile: Profile) => void
  onClear: () => void
}) {
  const [customSkill, setCustomSkill] = useState('')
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

  return <section className="profile-form" aria-label="个人画像">
    <div className="profile-form-head">
      <h2><UserRound size={19} />个人画像</h2>
      {isProfileFilled(profile) && <button className="text-button danger" onClick={onClear}><Trash2 size={14} />清除画像</button>}
    </div>
    <p className="profile-note">填得越具体，匹配解释越有参考价值；只填一部分也可以，未填维度不扣分。画像只保存在当前浏览器 localStorage，不上传服务器。{MATCH_DISCLAIMER}</p>

    <fieldset className="profile-group">
      <legend>我的技能 / 关键词（多选，最多 {MAX_PROFILE_SKILLS} 个）</legend>
      <div className="skill-chips">
        {SKILL_OPTIONS.map(skill => <button
          key={skill} type="button" aria-pressed={profile.skills.includes(skill)}
          className={`skill-chip ${profile.skills.includes(skill) ? 'selected' : ''}`}
          onClick={() => toggleSkill(skill)}
        >{skill}</button>)}
        {customSkills.map(skill => <button
          key={skill} type="button" aria-pressed="true" className="skill-chip selected custom"
          aria-label={`移除关键词${skill}`} onClick={() => toggleSkill(skill)}
        >{skill}<X size={12} /></button>)}
      </div>
      <div className="custom-skill-row">
        <input
          type="text" value={customSkill} maxLength={24} aria-label="自定义技能关键词"
          placeholder="自定义关键词，如：剪映、Excel、烘焙"
          onChange={event => setCustomSkill(event.target.value)}
          onKeyDown={event => { if (event.key === 'Enter') { event.preventDefault(); addCustomSkill() } }}
        />
        <button type="button" className="secondary-button" onClick={addCustomSkill}><Plus size={14} />添加</button>
      </div>
    </fieldset>

    <div className="profile-grid">
      <label className="profile-field"><span>我所在地区</span>
        <select aria-label="我所在地区" value={profile.region}
          onChange={event => onChange({ ...profile, region: event.target.value as ProfileRegion })}>
          <option value="">未填写</option>
          <option value="CN">中国大陆</option>
          <option value="NA">北美</option>
          <option value="EU">欧洲</option>
          <option value="APAC">亚太（中国大陆以外）</option>
          <option value="LATAM">拉美</option>
          <option value="MENA">非洲 / 中东</option>
        </select>
      </label>
      <label className="profile-field"><span>能接受的启动预算上限</span>
        <select aria-label="能接受的启动预算上限" value={profile.budget}
          onChange={event => onChange({ ...profile, budget: event.target.value as ProfileBudget })}>
          <option value="">未填写</option>
          <option value="zero">无需新增资金</option>
          <option value="low">低于 $100</option>
          <option value="medium">$100–1,000</option>
          <option value="high">$1,000 以上</option>
        </select>
      </label>
      <label className="profile-field"><span>每周可投入时间（小时）</span>
        <input type="number" inputMode="numeric" min="0" max="80" aria-label="每周可投入时间（小时）"
          placeholder="如 10" value={profile.weeklyHours ?? ''}
          onChange={event => {
            const value = event.target.value === '' ? null : Number(event.target.value)
            onChange({ ...profile, weeklyHours: value !== null && Number.isFinite(value) && value > 0 ? Math.min(80, value) : null })
          }} />
      </label>
      <label className="profile-field"><span>线上 / 线下偏好</span>
        <select aria-label="线上线下偏好" value={profile.modePreference}
          onChange={event => onChange({ ...profile, modePreference: event.target.value as ModePreference })}>
          <option value="any">不限</option>
          <option value="online">偏好线上</option>
          <option value="offline">偏好线下实体</option>
        </select>
      </label>
      <label className="profile-field"><span>风险偏好</span>
        <select aria-label="风险偏好" value={profile.riskPreference}
          onChange={event => onChange({ ...profile, riskPreference: event.target.value as RiskPreference })}>
          <option value="">未填写</option>
          <option value="low">只接受较低风险</option>
          <option value="medium">可接受中等风险</option>
          <option value="high">可接受较高风险</option>
        </select>
      </label>
    </div>
    <p className="profile-saved-note" role="status">{isProfileFilled(profile)
      ? '画像已保存在本地。回到「发现项目」，选择排序「最适合我」即可按匹配分查看。'
      : '尚未填写画像：发现页不会显示匹配分，避免用假分数误导你。'}</p>
  </section>
}
