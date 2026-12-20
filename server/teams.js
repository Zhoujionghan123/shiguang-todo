import { randomBytes, createHash } from 'node:crypto'
import { transaction } from './db.js'
import { fail, text, resourceId, bodyFields } from './validation.js'

const hash = value => createHash('sha256').update(value).digest('hex')
const id = value => resourceId(String(value))

export function teams(app, pool) {
  app.get('/api/teams', async (req, res) => {
    const me = req.auth.user.id
    const [spaces] = await pool.execute(
      'SELECT t.id,t.name,t.owner FROM teams t JOIN team_members m ON m.team=t.id WHERE m.member_id=? ORDER BY t.id DESC', [me])
    const [members] = await pool.execute(
      'SELECT m.team,u.id,u.name FROM team_members m JOIN users u ON u.id=m.member_id JOIN team_members mine ON mine.team=m.team WHERE mine.member_id=? ORDER BY u.id', [me])
    const [items] = await pool.execute(
      'SELECT i.* FROM team_items i JOIN team_members m ON m.team=i.team WHERE m.member_id=? ORDER BY i.done,i.id DESC', [me])
    const [events] = await pool.execute(
      'SELECT e.*,u.name FROM team_events e JOIN users u ON u.id=e.actor JOIN team_members m ON m.team=e.team WHERE m.member_id=? ORDER BY e.id DESC', [me])
    res.json({ me, spaces: spaces.map(s => ({ ...s, events:events.filter(e=>e.team===s.id), members: members.filter(m => m.team === s.id), items: items.filter(i => i.team === s.id) })) })
  })

  app.post('/api/teams', async (req, res) => {
    const me = req.auth.user.id
    const b = bodyFields(req.body, ['action','team','name','code','title','assignee','item','done','member','message'])
    const result = await transaction(pool, async db => {
      const run = async (sql, params) => (await db.execute(sql, params))[0]
      if (b.action === 'create' || b.action === 'join') {
        let team
        if (b.action === 'create') {
          team = (await run('INSERT INTO teams(owner,name) VALUES(?,?)', [me,text(b.name,'空间名称',1,50)])).insertId
        } else {
          const [space] = await run('SELECT id FROM teams WHERE invite=? AND expires>UTC_TIMESTAMP() FOR UPDATE',
            [hash(text(b.code,'邀请码',16,16))])
          if (!space) fail('邀请码已失效，请联系创建者')
          team = space.id
          if ((await run('SELECT 1 FROM team_members WHERE team=? AND member_id=?',[team,me])).length) fail('你已加入该空间')
          await run('UPDATE teams SET invite=NULL WHERE id=?',[team])
        }
        await run('INSERT INTO team_members(team,member_id) VALUES(?,?)',[team,me])
        return { team }
      }
      const team = id(b.team)
      const [space] = await run('SELECT owner FROM teams WHERE id=? FOR UPDATE',[team])
      const member = async who => (await run('SELECT 1 FROM team_members WHERE team=? AND member_id=?',[team,who])).length
      if (!space || !await member(me)) fail('空间不存在',404)
      const owner = space.owner === me
      if (b.action === 'invite') {
        if (!owner) fail('仅创建者可邀请成员',403)
        const code = randomBytes(12).toString('base64url')
        await run('UPDATE teams SET invite=?, expires=UTC_TIMESTAMP()+INTERVAL 24 HOUR WHERE id=?',[hash(code),team])
        return { code, team }
      }
      const record = (message,item=null) => run('INSERT INTO team_events(team,actor,message,item,created) VALUES(?,?,?,?,UTC_TIMESTAMP())',[team,me,message,item])
      if (b.action === 'leave' || b.action === 'remove') {
        const target = b.action === 'leave' ? me : id(b.member)
        if (target === space.owner || (!owner && target !== me)) fail('不能移除该成员',403)
        if (!await member(target)) fail('成员不存在',404)
        await run('UPDATE team_items SET assignee=NULL WHERE team=? AND assignee=?',[team,target])
        await run('DELETE FROM team_members WHERE team=? AND member_id=?',[team,target])
        await run('UPDATE teams SET invite=NULL WHERE id=?',[team])
        await record(target===me?'退出了空间':'移除了成员 #'+target)
      } else if (b.action === 'comment') {
        const item=id(b.item)
        if (!(await run('SELECT id FROM team_items WHERE team=? AND id=?',[team,item])).length) fail('任务不存在',404)
        await record(text(b.message,'评论',1,500),item)
      } else if (b.action === 'add' || b.action === 'assign') {
        const who = b.assignee == null ? null : id(b.assignee)
        if (who && !await member(who)) fail('请选择空间成员')
        if (b.action === 'add') {
          await record('添加了 '+text(b.title,'任务',1,200)+(who?' → #'+who:''))
          await run('INSERT INTO team_items(team,title,assignee) VALUES(?,?,?)',[team,text(b.title,'任务',1,200),who])
        } else {
          if (!owner) fail('仅创建者可重新指派',403)
          const [task] = await run('SELECT title FROM team_items WHERE team=? AND id=?',[team,id(b.item)])
          if (!task) fail('任务不存在',404)
          await record(task.title+(who?' → #'+who:' 已取消指派'))
          const result = await run('UPDATE team_items SET assignee=? WHERE team=? AND id=?',[who,team,id(b.item)])
          if (!result.affectedRows) fail('任务不存在',404)
        }
      } else if (b.action === 'toggle' && typeof b.done === 'boolean') {
        const [item] = await run('SELECT title,done,assignee FROM team_items WHERE team=? AND id=?',[team,id(b.item)])
        if (!item) fail('任务不存在',404)
        if (!owner && item.assignee && item.assignee !== me) fail('仅负责人或空间创建者可操作',403)
        if (!!item.done !== b.done) await record((b.done?'完成了 ':'恢复了 ')+item.title)
        await run('UPDATE team_items SET done=? WHERE team=? AND id=?',[b.done,team,id(b.item)])
      } else fail('操作无效')
      return { team }
    })
    res.json(result)
  })
}
