import { DatabaseSync } from 'node:sqlite';
import { randomInt, randomUUID } from 'node:crypto';
import { day, check, validateRule, decide, normalize, matches, numeric, events, deleteRequest } from './rules.js';
import { GraphError } from './instagram.js';

export class Engine {
  constructor(file, config, graph, now = Date.now) {
    this.db = new DatabaseSync(file);
    this.config = config;
    this.graph = graph;
    this.now = now;
    this.db.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA secure_delete = ON;
      PRAGMA busy_timeout = 3000;
      CREATE TABLE IF NOT EXISTS rules (
        id TEXT PRIMARY KEY, media TEXT UNIQUE, data TEXT NOT NULL, updated INTEGER NOT NULL
      );
      CREATE TABLE IF NOT EXISTS jobs (
        key TEXT PRIMARY KEY, uid TEXT, rule TEXT, kind TEXT, at INTEGER, state TEXT,
        attempts INTEGER DEFAULT 0, due INTEGER DEFAULT 0, detail TEXT DEFAULT ''
      );
      CREATE INDEX IF NOT EXISTS queue ON jobs(state,due);
      CREATE INDEX IF NOT EXISTS user_jobs ON jobs(uid,rule,at);
      CREATE TABLE IF NOT EXISTS pending (
        uid TEXT, rule TEXT, word TEXT, mid TEXT, since INTEGER, reminded INTEGER DEFAULT 0,
        PRIMARY KEY(uid,rule)
      );
      CREATE TABLE IF NOT EXISTS private_attempts (at INTEGER NOT NULL);
      CREATE TABLE IF NOT EXISTS history (
        at INTEGER, title TEXT, action TEXT, detail TEXT
      );
    `);
  }

  run(sql, ...args) { return this.db.prepare(sql).run(...args); }
  get(sql, ...args) { return this.db.prepare(sql).get(...args); }
  all(sql, ...args) { return this.db.prepare(sql).all(...args); }
  transaction(fn) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const result = fn();
      this.db.exec('COMMIT');
      return result;
    } catch (e) {
      this.db.exec('ROLLBACK');
      throw e;
    }
  }

  recover() {
    for (const job of this.all("SELECT * FROM jobs WHERE state='sending'")) {
      if (job.kind === 'public') {
        this.finish(job, 'public_uncertain', '게시 중 서버가 종료됐습니다. Instagram에서 대댓글을 확인하세요.');
      } else {
        this.finish(job, 'uncertain', '발송 중 서버가 종료됐습니다. Instagram에서 발송 여부를 확인하세요.');
      }
    }
    this.cleanup();
  }

  cleanup() {
    this.run('DELETE FROM private_attempts WHERE at<=?', this.now() - 3600000);
    this.run('DELETE FROM jobs WHERE at < ?', this.now() - 8 * day);
    this.run('DELETE FROM pending WHERE since < ?', this.now() - 7 * day);
    this.run('DELETE FROM history WHERE at < ?', this.now() - 30 * day);
  }

  rule(id) {
    const row = this.get('SELECT data FROM rules WHERE id=?', id);
    return row && JSON.parse(row.data);
  }
  rules() {
    return this.all('SELECT data FROM rules ORDER BY updated DESC').map(row => JSON.parse(row.data));
  }
  history() { return this.all('SELECT * FROM history ORDER BY rowid DESC LIMIT 150'); }

  clear(id) {
    this.run('DELETE FROM pending WHERE rule=?', id);
    this.run("UPDATE jobs SET state='cancelled' WHERE rule=? AND state='queued'", id);
  }
  remove(id) {
    this.transaction(() => {
      check(this.rule(id), '자동화를 찾지 못했습니다.');
      this.clear(id);
      this.run('DELETE FROM rules WHERE id=?', id);
    });
  }
  save(data) {
    const rule = validateRule(data);
    const old = data.id && this.rule(data.id);
    check(!data.id || old, '이미 삭제된 자동화입니다.');
    const id = old?.id || randomUUID();
    if (rule.enabled) {
      check(rule.media, '실제 발송을 시작하려면 게시물부터 선택하세요.');
      check(this.config.account && this.config.subscribed, '연결 설정에서 계정 연결과 웹훅 구독을 마쳐 주세요.');
    }
    check(!rule.media || !this.get('SELECT id FROM rules WHERE media=? AND id<>?', rule.media, id),
      '이 게시물에는 이미 자동화가 있습니다. 기존 자동화를 수정하세요.');
    const saved = { ...rule, id };
    this.transaction(() => {
      if (!rule.enabled || rule.media !== old?.media) this.clear(id);
      this.run('INSERT OR REPLACE INTO rules VALUES(?,?,?,?)',
        id, rule.media || null, JSON.stringify(saved), this.now());
    });
    return saved;
  }

  enqueue(payload) {
    return this.transaction(() => {
      const batch = events(payload, this.config.account, this.now(), this.config.username);
      // Only a signed, inbound DM for the connected account can trigger erasure.
      // Resolve the subject from the sender, never from an ID typed into a message.
      const erased = new Set();
      for (const e of batch) {
        if (e.kind !== 'reply' || normalize(e.text) !== deleteRequest) continue;
        erased.add(e.user);
        this.run('DELETE FROM pending WHERE uid=?', e.user);
        this.run('DELETE FROM jobs WHERE uid=?', e.user);
      }
      for (const e of batch) {
        if (erased.has(e.user)) continue;
        let rule;
        if (e.kind === 'comment') {
          const row = this.get('SELECT data FROM rules WHERE media=?', e.media);
          if (!row) continue;
          rule = JSON.parse(row.data);
          if (!rule.enabled || !matches(rule, e.text)) continue;
        } else {
          const open = this.all('SELECT * FROM pending WHERE uid=? AND since>=? AND since<=?',
            e.user, this.now() - 7 * day, e.at + 5000);
          const relevant = open.filter(p => normalize(p.word) === normalize(e.text) &&
            (!e.target || e.target === p.mid));
          if (relevant.length !== 1) continue;
          rule = this.rule(relevant[0].rule);
          if (!rule?.enabled) continue;
        }
        // Never make earlier queued comments or replies public retroactively.
        const kind = e.kind === 'comment' && !e.nested && rule.publicReplyEnabled ? 'comment_public' : e.kind;
        // No profile names, raw comments or DM bodies are retained.
        this.run(`INSERT OR IGNORE INTO jobs(key,uid,rule,kind,at,state) VALUES(?,?,?,?,?,'queued')`,
          e.key, e.user, rule.id, kind, e.at);
      }
      return new Set(batch.map(e => e.kind));
    });
  }

  finish(job, action, detail = '') {
    if (!this.get('SELECT 1 FROM jobs WHERE key=?', job.key)) return;
    if (action === 'uncertain') this.run('DELETE FROM pending WHERE uid=? AND rule=?', job.uid, job.rule);
    this.run('UPDATE jobs SET state=?,detail=? WHERE key=?', action, detail, job.key);
    if (action !== 'skipped') {
      this.run('INSERT INTO history VALUES(?,?,?,?)', this.now(), this.rule(job.rule)?.title || '삭제된 자동화', action, detail);
    }
  }

  async work(job) {
    const { uid, rule: id, at } = job;
    const rule = this.rule(id);
    const reply = job.kind === 'reply';
    const expired = () => this.now() - at >= (reply ? day : 7 * day);
    if (!rule?.enabled || expired()) return this.finish(job, 'skipped');
    const pending = this.get('SELECT * FROM pending WHERE uid=? AND rule=? AND since>=?', uid, id, this.now() - 7 * day);
    if (reply && (!pending || pending.since > at + 5000)) return this.finish(job, 'skipped');
    if (!reply && (pending || this.get(`SELECT 1 FROM jobs WHERE uid=? AND rule=? AND at>=?
        AND state IN ('final','uncertain')`, uid, id, this.now() - day))) return this.finish(job, 'skipped');

    // Keep bursts of private comment replies below the account's hourly limit.
    if (!reply) {
      this.run('DELETE FROM private_attempts WHERE at<=?', this.now() - 3600000);
      const budget = this.get('SELECT count(*) AS n, min(at) AS oldest FROM private_attempts');
      if (budget.n >= 750) {
        this.run('UPDATE jobs SET due=? WHERE key=?', budget.oldest + 3600000, job.key);
        return;
      }
    }
    let follows;
    try {
      follows = await this.graph.follows(uid);
    } catch (e) {
      if (e.transient && job.attempts < 3) {
        this.run("UPDATE jobs SET attempts=attempts+1,due=? WHERE key=? AND state='queued'",
          this.now() + [10000,60000,300000][job.attempts], job.key);
        return;
      }
      return this.finish(job, 'error', e instanceof GraphError ? e.message : '팔로우 조회 실패');
    }
    // Do not submit a send if the operator stopped or changed the rule during a lookup.
    if (expired() || this.get('SELECT state FROM jobs WHERE key=?', job.key)?.state !== 'queued' ||
        JSON.stringify(rule) !== JSON.stringify(this.rule(id))) return this.finish(job, 'skipped');
    let word = pending?.word || rule.word;
    if (!reply) {
      const taken = new Set(this.all('SELECT word FROM pending WHERE uid=?', uid).map(p => normalize(p.word)));
      for (let n = 2; taken.has(normalize(word)); n++) word = rule.word + ' ' + n;
    }
    const decision = decide(rule, follows, { reply, reminded: pending?.reminded, word });
    if (!decision.text) {
      return this.finish(job, decision.kind, decision.kind === 'waiting' ?
        '아직 팔로우하지 않아 추가 안내를 생략했습니다.' : '팔로우 조회 불가. 다음 확인 답장을 기다립니다.');
    }
    // Persist intent before the POST. A timeout might mean Meta accepted it.
    this.transaction(() => {
      this.run("UPDATE jobs SET state='sending' WHERE key=?", job.key);
      if (!reply) this.run('INSERT INTO private_attempts VALUES (?)', this.now());
    });
    let sent;
    try {
      sent = await this.graph.send(reply ? { id: uid } : { comment_id: job.key.slice(2) }, decision.text);
    } catch (e) {
      return this.finish(job, e.transient ? 'uncertain' : 'error',
        (e instanceof GraphError ? e.message : '발송 실패') + (e.transient ? ' Instagram에서 발송 여부를 확인하세요.' : ''));
    }
    const publicJob = this.transaction(() => {
      // The sender may have requested erasure while the HTTP request was in flight.
      if (!this.get("SELECT 1 FROM jobs WHERE key=? AND state='sending'", job.key)) return;
      const current = this.rule(id);
      if (decision.kind === 'final') {
        this.run('DELETE FROM pending WHERE uid=? AND rule=?', uid, id);
      } else if (current?.enabled && current.media === rule.media) {
        const recipient = numeric(sent.user) ? sent.user : uid;
        if (recipient !== uid) this.run('UPDATE jobs SET uid=? WHERE key=?', recipient, job.key);
        this.run('INSERT OR REPLACE INTO pending VALUES(?,?,?,?,?,?)',
          recipient, id, word, sent.id, pending?.since ?? this.now(), reply ? 1 : 0);
      }
      this.finish(job, decision.kind, follows === true ? '팔로우 확인 완료' :
        follows === false ? '미팔로워 · 답장 대기 중' : '조회 동의 필요 · 답장 대기 중');
      // Commit the DM result and a separate, single-use public intent together.
      // A failed public POST must never undo a DM or clear a pending answer.
      if (job.kind !== 'comment_public' || !rule.publicReplyEnabled ||
          !rule.publicReplies?.length || JSON.stringify(current) !== JSON.stringify(rule)) return;
      const key = 'p:' + job.key.slice(2);
      const inserted = this.run(`INSERT OR IGNORE INTO jobs(key,uid,rule,kind,at,state)
        SELECT ?,uid,rule,'public',at,'sending' FROM jobs WHERE key=?`, key, job.key);
      if (inserted.changes) return { key, rule:id };
    });
    if (!publicJob) return;
    const message = rule.publicReplies[randomInt(rule.publicReplies.length)];
    try {
      await this.graph.replyToComment(job.key.slice(2), message);
    } catch (e) {
      const uncertain = !(e instanceof GraphError) || e.transient;
      return this.finish(publicJob, uncertain ? 'public_uncertain' : 'public_error',
        uncertain ? 'DM 발송 완료 · Instagram에서 대댓글 게시 여부를 확인하세요.' : 'DM 발송 완료 · ' + e.message);
    }
    this.finish(publicJob, 'public_sent', '첫 DM 발송 후 원댓글에 답했습니다.');
  }

  async drain() {
    if (this.busy || !this.config.subscribed) return;
    this.busy = true;
    try {
      for (;;) {
        const job = this.get("SELECT * FROM jobs WHERE state='queued' AND due<=? ORDER BY rowid LIMIT 1", this.now());
        if (!job) break;
        await this.work(job);
      }
    } finally {
      this.busy = false;
    }
  }
}
