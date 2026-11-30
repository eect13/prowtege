use rusqlite::{params, Connection, TransactionBehavior};
use serde::{Deserialize, Serialize};
use serde_json::{json, Map, Value};
use std::collections::HashMap;
use std::fs;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};
use std::time::{Instant, SystemTime, UNIX_EPOCH};

const ENTITY_KINDS: &[&str] = &[
    "banks",
    "accounts",
    "customers",
    "vendors",
    "employees",
    "invoices",
    "bills",
    "receipts",
    "checks",
    "budgetItems",
    "recurrences",
    "reconHistory",
    "closeHistory",
    "audit",
];

pub struct DbState {
    pub conn: Arc<Mutex<Connection>>,
    pub path: PathBuf,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct DbInfo {
    pub engine: String,
    pub path: String,
    pub size_bytes: u64,
    pub wal_mode: String,
    pub company_count: u64,
    pub journal_count: u64,
    pub fts_count: u64,
    pub schema_version: u32,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct WorkspaceSnapshot {
    pub companies: HashMap<String, Value>,
    pub company_order: Vec<String>,
    pub active_company_id: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SaveMetrics {
    pub saved_at: u64,
    pub elapsed_ms: f64,
    pub size_bytes: u64,
    pub journal_count: u64,
    pub fts_count: u64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct CheckpointMetrics {
    pub busy: i64,
    pub log_frames: i64,
    pub checkpointed_frames: i64,
    pub size_bytes: u64,
    pub elapsed_ms: f64,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct SearchHit {
    pub kind: String,
    pub source_id: String,
    pub date: String,
    pub bank_id: String,
    pub amount: i64,
    pub title: String,
    pub subtitle: String,
}

#[derive(Debug, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct JournalPage {
    pub items: Vec<Value>,
    pub next_cursor_date: Option<String>,
    pub next_cursor_id: Option<String>,
    pub has_more: bool,
}

fn now_epoch_ms() -> u64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|d| d.as_millis() as u64)
        .unwrap_or(0)
}

fn db_file_size(path: &Path) -> u64 {
    let main_size = fs::metadata(path).map(|m| m.len()).unwrap_or(0);
    let wal_path = PathBuf::from(format!("{}-wal", path.display()));
    let wal_size = fs::metadata(&wal_path).map(|m| m.len()).unwrap_or(0);
    main_size.saturating_add(wal_size)
}

pub fn init_connection(path: &Path) -> Result<Connection, String> {
    if let Some(parent) = path.parent() {
        fs::create_dir_all(parent).map_err(|e| format!("Failed creating DB directory: {e}"))?;
    }
    let conn =
        Connection::open(path).map_err(|e| format!("Failed opening SQLite database: {e}"))?;
    init_schema(&conn)?;
    Ok(conn)
}

pub fn init_schema(conn: &Connection) -> Result<(), String> {
    conn.execute_batch(
        "
        PRAGMA journal_mode = WAL;
        PRAGMA synchronous = NORMAL;
        PRAGMA foreign_keys = ON;
        PRAGMA temp_store = MEMORY;
        PRAGMA cache_size = -16000;
        PRAGMA busy_timeout = 5000;

        CREATE TABLE IF NOT EXISTS meta (
            key TEXT PRIMARY KEY,
            value TEXT NOT NULL
        );

        CREATE TABLE IF NOT EXISTS companies (
            id TEXT PRIMARY KEY,
            name TEXT NOT NULL,
            sort_order INTEGER NOT NULL,
            settings_json TEXT NOT NULL,
            next_numbers_json TEXT NOT NULL,
            register_order_json TEXT NOT NULL,
            updated_at INTEGER NOT NULL
        );

        CREATE TABLE IF NOT EXISTS entities (
            company_id TEXT NOT NULL,
            kind TEXT NOT NULL,
            id TEXT NOT NULL,
            sort_idx INTEGER NOT NULL,
            payload_json TEXT NOT NULL,
            PRIMARY KEY (company_id, kind, id),
            FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_entities_company_kind
            ON entities(company_id, kind, sort_idx);

        CREATE TABLE IF NOT EXISTS journals (
            company_id TEXT NOT NULL,
            id TEXT NOT NULL,
            date TEXT NOT NULL,
            source_type TEXT NOT NULL,
            source_id TEXT NOT NULL,
            description TEXT NOT NULL,
            created_at INTEGER NOT NULL,
            payload_json TEXT NOT NULL,
            PRIMARY KEY (company_id, id),
            FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_journals_keyset
            ON journals(company_id, date DESC, id DESC);

        CREATE INDEX IF NOT EXISTS idx_journals_source
            ON journals(company_id, source_type, source_id);

        CREATE TABLE IF NOT EXISTS journal_lines (
            company_id TEXT NOT NULL,
            journal_id TEXT NOT NULL,
            line_id TEXT NOT NULL,
            account_id TEXT NOT NULL,
            debit INTEGER NOT NULL,
            credit INTEGER NOT NULL,
            memo TEXT NOT NULL,
            PRIMARY KEY (company_id, journal_id, line_id),
            FOREIGN KEY (company_id) REFERENCES companies(id) ON DELETE CASCADE
        );

        CREATE INDEX IF NOT EXISTS idx_jlines_account
            ON journal_lines(company_id, account_id);

        CREATE VIRTUAL TABLE IF NOT EXISTS search_fts USING fts5(
            company_id UNINDEXED,
            kind UNINDEXED,
            source_id UNINDEXED,
            date UNINDEXED,
            bank_id UNINDEXED,
            amount UNINDEXED,
            title,
            subtitle,
            body,
            tokenize='unicode61'
        );

        INSERT OR IGNORE INTO meta(key, value) VALUES ('schema_version', '1');
        ",
    )
    .map_err(|e| format!("Failed initializing SQLite schema: {e}"))?;
    Ok(())
}

fn str_field(val: &Value, key: &str) -> String {
    val.get(key)
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string()
}

fn i64_field(val: &Value, key: &str) -> i64 {
    val.get(key).and_then(|v| v.as_i64()).unwrap_or(0)
}

fn is_fts_entity_kind(kind: &str) -> bool {
    matches!(
        kind,
        "banks" | "customers" | "vendors" | "checks" | "receipts" | "invoices" | "bills"
    )
}

fn is_fts_lookup_kind(kind: &str) -> bool {
    matches!(kind, "banks" | "customers" | "vendors")
}

struct FtsLookups {
    bank_by_account: HashMap<String, String>,
    bank_names: HashMap<String, String>,
    cust_names: HashMap<String, String>,
    vend_names: HashMap<String, String>,
}

fn load_fts_lookups(
    tx: &rusqlite::Transaction<'_>,
    company_id: &str,
) -> Result<FtsLookups, String> {
    let mut bank_by_account = HashMap::new();
    let mut bank_names = HashMap::new();
    let mut cust_names = HashMap::new();
    let mut vend_names = HashMap::new();

    let mut stmt = tx
        .prepare_cached(
            "SELECT kind, payload_json FROM entities
             WHERE company_id = ?1 AND kind IN ('banks', 'customers', 'vendors')",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![company_id], |row| {
            Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
        })
        .map_err(|e| e.to_string())?;

    for row in rows {
        let (kind, payload) = row.map_err(|e| e.to_string())?;
        let Ok(val) = serde_json::from_str::<Value>(&payload) else {
            continue;
        };
        match kind.as_str() {
            "banks" => {
                let bid = str_field(&val, "id");
                let aid = str_field(&val, "accountId");
                let nick = str_field(&val, "nickname");
                if !aid.is_empty() && !bid.is_empty() {
                    bank_by_account.insert(aid, bid.clone());
                }
                if !bid.is_empty() {
                    bank_names.insert(bid, nick);
                }
            }
            "customers" => {
                cust_names.insert(str_field(&val, "id"), str_field(&val, "name"));
            }
            "vendors" => {
                vend_names.insert(str_field(&val, "id"), str_field(&val, "name"));
            }
            _ => {}
        }
    }

    Ok(FtsLookups {
        bank_by_account,
        bank_names,
        cust_names,
        vend_names,
    })
}

fn delete_fts_row(
    tx: &rusqlite::Transaction<'_>,
    company_id: &str,
    kind: &str,
    source_id: &str,
) -> Result<(), String> {
    let mut stmt = tx
        .prepare_cached(
            "DELETE FROM search_fts WHERE company_id = ?1 AND kind = ?2 AND source_id = ?3",
        )
        .map_err(|e| e.to_string())?;
    stmt.execute(params![company_id, kind, source_id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn delete_fts_source_any_kind(
    tx: &rusqlite::Transaction<'_>,
    company_id: &str,
    source_id: &str,
    kinds: &[&str],
) -> Result<(), String> {
    for k in kinds {
        delete_fts_row(tx, company_id, k, source_id)?;
    }
    Ok(())
}

fn insert_fts_check(
    stmt_fts: &mut rusqlite::CachedStatement<'_>,
    company_id: &str,
    c: &Value,
    lookups: &FtsLookups,
) -> Result<(), String> {
    let cid = str_field(c, "id");
    let num = str_field(c, "checkNumber");
    let payee = str_field(c, "payee");
    let date = str_field(c, "issueDate");
    let bid = str_field(c, "bankId");
    let amt = i64_field(c, "amount");
    let memo = str_field(c, "memo");
    let bname = lookups.bank_names.get(&bid).cloned().unwrap_or_default();
    let title = if payee.is_empty() {
        format!("Check #{num}")
    } else {
        payee.clone()
    };
    let subtitle = format!("Check #{num} · {bname} · {date}");
    let body = format!("{num} {payee} {memo} {bname} {date} {}", amt as f64 / 100.0);
    stmt_fts
        .execute(params![
            company_id, "check", cid, date, bid, amt, title, subtitle, body
        ])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn insert_fts_receipt(
    stmt_fts: &mut rusqlite::CachedStatement<'_>,
    company_id: &str,
    r: &Value,
    lookups: &FtsLookups,
) -> Result<(), String> {
    let rid = str_field(r, "id");
    let num = str_field(r, "number");
    let cnum = str_field(r, "checkNumber");
    let rkind = str_field(r, "kind");
    let line_kind = if rkind == "payment" {
        "payment"
    } else {
        "receipt"
    };
    let party = str_field(r, "receivedFrom");
    let date = str_field(r, "date");
    let bid = str_field(r, "bankId");
    let amt = i64_field(r, "amount");
    let memo = str_field(r, "memo");
    let bname = lookups.bank_names.get(&bid).cloned().unwrap_or_default();
    let title = if party.is_empty() {
        num.clone()
    } else {
        party.clone()
    };
    let subtitle = format!("{num} · {bname} · {date}");
    let body = format!(
        "{num} {cnum} {party} {memo} {bname} {date} {}",
        amt as f64 / 100.0
    );
    stmt_fts
        .execute(params![
            company_id, line_kind, rid, date, bid, amt, title, subtitle, body
        ])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn insert_fts_invoice(
    stmt_fts: &mut rusqlite::CachedStatement<'_>,
    company_id: &str,
    inv: &Value,
    lookups: &FtsLookups,
) -> Result<(), String> {
    let iid = str_field(inv, "id");
    let num = str_field(inv, "number");
    let cname = lookups
        .cust_names
        .get(&str_field(inv, "customerId"))
        .cloned()
        .unwrap_or_default();
    let date = str_field(inv, "date");
    let notes = str_field(inv, "notes");
    let body = format!("{num} {cname} {notes} {date} invoice");
    stmt_fts
        .execute(params![
            company_id,
            "invoice",
            iid,
            date,
            "",
            0_i64,
            format!("{num} · {cname}"),
            format!("Invoice · {date}"),
            body
        ])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn insert_fts_bill(
    stmt_fts: &mut rusqlite::CachedStatement<'_>,
    company_id: &str,
    bill: &Value,
    lookups: &FtsLookups,
) -> Result<(), String> {
    let bid_doc = str_field(bill, "id");
    let num = str_field(bill, "number");
    let vname = lookups
        .vend_names
        .get(&str_field(bill, "vendorId"))
        .cloned()
        .unwrap_or_default();
    let date = str_field(bill, "date");
    let amt = i64_field(bill, "amount");
    let memo = str_field(bill, "memo");
    let body = format!("{num} {vname} {memo} {date} bill {}", amt as f64 / 100.0);
    stmt_fts
        .execute(params![
            company_id,
            "bill",
            bid_doc,
            date,
            "",
            amt,
            format!("{num} · {vname}"),
            format!("Bill · {date}"),
            body
        ])
        .map_err(|e| e.to_string())?;

    if let Some(pays) = bill.get("payments").and_then(|v| v.as_array()) {
        for p in pays {
            let pid = str_field(p, "id");
            let pdate = str_field(p, "date");
            let pbank = str_field(p, "bankId");
            let pamt = i64_field(p, "amount");
            let bname = lookups.bank_names.get(&pbank).cloned().unwrap_or_default();
            stmt_fts
                .execute(params![
                    company_id,
                    "bill-payment",
                    pid,
                    pdate,
                    pbank,
                    pamt,
                    vname,
                    format!("Bill {num} payment · {bname} · {pdate}"),
                    format!("Bill {num} {vname} {bname} {pdate} {}", pamt as f64 / 100.0)
                ])
                .map_err(|e| e.to_string())?;
        }
    }
    Ok(())
}

fn insert_fts_journal(
    stmt_fts: &mut rusqlite::CachedStatement<'_>,
    company_id: &str,
    j: &Value,
    lookups: &FtsLookups,
) -> Result<(), String> {
    let stype = str_field(j, "sourceType");
    if stype != "deposit" && stype != "expense" && stype != "transfer" {
        return Ok(());
    }
    let jid = str_field(j, "id");
    let date = str_field(j, "date");
    let desc = str_field(j, "description");
    let mut bank_id = String::new();
    let mut amt: i64 = 0;
    let mut bank_net: i64 = 0;
    if let Some(lines) = j.get("lines").and_then(|v| v.as_array()) {
        for l in lines {
            let d = i64_field(l, "debit");
            let c = i64_field(l, "credit");
            amt += d;
            let aid = str_field(l, "accountId");
            if let Some(found) = lookups.bank_by_account.get(&aid) {
                if bank_id.is_empty() && ((stype == "transfer" && c > 0) || stype != "transfer") {
                    bank_id = found.clone();
                }
                if stype != "transfer" {
                    bank_net += d - c;
                }
            }
        }
    }
    if stype != "transfer" && bank_net != 0 {
        amt = bank_net.abs();
    }
    let bname = lookups
        .bank_names
        .get(&bank_id)
        .cloned()
        .unwrap_or_default();
    let body = format!("{desc} {stype} {bname} {date} {}", amt as f64 / 100.0);
    stmt_fts
        .execute(params![
            company_id,
            stype,
            jid,
            date,
            bank_id,
            amt,
            desc,
            format!("{stype} · {bname} · {date}"),
            body
        ])
        .map_err(|e| e.to_string())?;
    Ok(())
}

fn delete_bill_fts_from_payload(
    tx: &rusqlite::Transaction<'_>,
    company_id: &str,
    bill_id: &str,
    old_payload: Option<&str>,
) -> Result<(), String> {
    delete_fts_row(tx, company_id, "bill", bill_id)?;
    if let Some(raw) = old_payload {
        if let Ok(val) = serde_json::from_str::<Value>(raw) {
            if let Some(pays) = val.get("payments").and_then(|v| v.as_array()) {
                for p in pays {
                    let pid = str_field(p, "id");
                    if !pid.is_empty() {
                        delete_fts_row(tx, company_id, "bill-payment", &pid)?;
                    }
                }
            }
        }
    }
    Ok(())
}

fn rebuild_company_fts_from_db(
    tx: &rusqlite::Transaction<'_>,
    company_id: &str,
) -> Result<(), String> {
    tx.execute(
        "DELETE FROM search_fts WHERE company_id = ?1",
        params![company_id],
    )
    .map_err(|e| e.to_string())?;

    let lookups = load_fts_lookups(tx, company_id)?;

    let mut ent_rows: Vec<(String, Value)> = Vec::new();
    {
        let mut stmt = tx
            .prepare_cached(
                "SELECT kind, payload_json FROM entities
                 WHERE company_id = ?1 AND kind IN ('checks', 'receipts', 'invoices', 'bills')",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![company_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;
        for r in rows {
            let (kind, payload) = r.map_err(|e| e.to_string())?;
            if let Ok(val) = serde_json::from_str::<Value>(&payload) {
                ent_rows.push((kind, val));
            }
        }
    }

    let mut j_rows: Vec<Value> = Vec::new();
    {
        let mut stmt = tx
            .prepare_cached(
                "SELECT payload_json FROM journals
                 WHERE company_id = ?1 AND source_type IN ('deposit', 'expense', 'transfer')",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![company_id], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        for r in rows {
            let payload = r.map_err(|e| e.to_string())?;
            if let Ok(val) = serde_json::from_str::<Value>(&payload) {
                j_rows.push(val);
            }
        }
    }

    let mut stmt_fts = tx
        .prepare_cached(
            "INSERT INTO search_fts (company_id, kind, source_id, date, bank_id, amount, title, subtitle, body)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
        )
        .map_err(|e| e.to_string())?;

    for (kind, val) in &ent_rows {
        match kind.as_str() {
            "checks" => insert_fts_check(&mut stmt_fts, company_id, val, &lookups)?,
            "receipts" => insert_fts_receipt(&mut stmt_fts, company_id, val, &lookups)?,
            "invoices" => insert_fts_invoice(&mut stmt_fts, company_id, val, &lookups)?,
            "bills" => insert_fts_bill(&mut stmt_fts, company_id, val, &lookups)?,
            _ => {}
        }
    }
    for j in &j_rows {
        insert_fts_journal(&mut stmt_fts, company_id, j, &lookups)?;
    }

    Ok(())
}

fn verify_journal_balance(j: &Value) -> Result<(), String> {
    let j_id = str_field(j, "id");
    let lines = j
        .get("lines")
        .and_then(|v| v.as_array())
        .ok_or_else(|| format!("Journal {j_id} missing lines array"))?;
    let mut debit_sum: i64 = 0;
    let mut credit_sum: i64 = 0;
    for line in lines {
        let debit = i64_field(line, "debit");
        let credit = i64_field(line, "credit");
        if debit < 0 || credit < 0 {
            return Err(format!(
                "Negative journal amount in {j_id}: debit {debit}, credit {credit}"
            ));
        }
        debit_sum = debit_sum.saturating_add(debit);
        credit_sum = credit_sum.saturating_add(credit);
    }
    if debit_sum != credit_sum {
        return Err(format!(
            "Unbalanced journal {j_id}: debit {debit_sum} != credit {credit_sum}"
        ));
    }
    Ok(())
}

fn build_fts_query(raw: &str) -> Option<String> {
    let mut terms = Vec::new();
    for raw_part in raw.split(|c: char| !c.is_alphanumeric()) {
        let cleaned = raw_part.trim();
        if !cleaned.is_empty() {
            terms.push(format!("{cleaned}*"));
        }
    }
    if terms.is_empty() {
        None
    } else {
        Some(terms.join(" AND "))
    }
}

pub fn save_company_tx(
    conn: &mut Connection,
    company_id: &str,
    sort_order: i64,
    company: &Value,
    db_path: Option<&Path>,
) -> Result<SaveMetrics, String> {
    let started = Instant::now();
    let obj = company
        .as_object()
        .ok_or_else(|| "Company payload must be a JSON object".to_string())?;

    let settings = obj.get("settings").cloned().unwrap_or_else(|| json!({}));
    let name = settings
        .get("companyName")
        .and_then(|v| v.as_str())
        .unwrap_or("Company")
        .to_string();
    let next_numbers = obj.get("nextNumbers").cloned().unwrap_or_else(|| json!({}));
    let register_order = obj
        .get("registerOrder")
        .cloned()
        .unwrap_or_else(|| json!({}));

    let journals = obj
        .get("journals")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();

    // Verify double-entry balance invariant before mutating SQLite tables.
    for j in &journals {
        let j_id = str_field(j, "id");
        let lines = j
            .get("lines")
            .and_then(|v| v.as_array())
            .ok_or_else(|| format!("Journal {j_id} missing lines array"))?;
        let mut debit_sum: i64 = 0;
        let mut credit_sum: i64 = 0;
        for line in lines {
            debit_sum = debit_sum.saturating_add(i64_field(line, "debit"));
            credit_sum = credit_sum.saturating_add(i64_field(line, "credit"));
        }
        if debit_sum != credit_sum {
            return Err(format!(
                "Unbalanced journal {j_id}: debit {debit_sum} != credit {credit_sum}"
            ));
        }
    }

    let now = now_epoch_ms() as i64;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Failed starting transaction: {e}"))?;

    let is_new_company: bool = !tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM companies WHERE id = ?1)",
            params![company_id],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0)
        .eq(&1);

    tx.execute(
        "INSERT INTO companies (id, name, sort_order, settings_json, next_numbers_json, register_order_json, updated_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
         ON CONFLICT(id) DO UPDATE SET
           name = excluded.name,
           sort_order = excluded.sort_order,
           settings_json = excluded.settings_json,
           next_numbers_json = excluded.next_numbers_json,
           register_order_json = excluded.register_order_json,
           updated_at = excluded.updated_at",
        params![
            company_id,
            name,
            sort_order,
            serde_json::to_string(&settings).map_err(|e| e.to_string())?,
            serde_json::to_string(&next_numbers).map_err(|e| e.to_string())?,
            serde_json::to_string(&register_order).map_err(|e| e.to_string())?,
            now,
        ],
    )
    .map_err(|e| format!("Failed upserting company: {e}"))?;

    let mut dirty_fts = is_new_company;

    // Incremental entity diffing: only rewrite entities whose sort_idx or JSON changed,
    // and delete entities removed from the snapshot.
    let mut existing_entities: HashMap<(String, String), (i64, String)> = HashMap::new();
    {
        let mut stmt = tx
            .prepare("SELECT kind, id, sort_idx, payload_json FROM entities WHERE company_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![company_id], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, i64>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for r in rows {
            let (kind, id, sort_idx, payload) = r.map_err(|e| e.to_string())?;
            existing_entities.insert((kind, id), (sort_idx, payload));
        }
    }

    {
        let mut stmt_ent = tx
            .prepare_cached(
                "INSERT OR REPLACE INTO entities (company_id, kind, id, sort_idx, payload_json)
                 VALUES (?1, ?2, ?3, ?4, ?5)",
            )
            .map_err(|e| e.to_string())?;

        for kind in ENTITY_KINDS {
            if let Some(arr) = obj.get(*kind).and_then(|v| v.as_array()) {
                for (idx, item) in arr.iter().enumerate() {
                    let mut id = str_field(item, "id");
                    if id.is_empty() {
                        id = format!("{kind}-{idx}");
                    }
                    let sort_idx = idx as i64;
                    let json_str = serde_json::to_string(item).map_err(|e| e.to_string())?;
                    if let Some((prev_idx, prev_json)) =
                        existing_entities.remove(&((*kind).to_string(), id.clone()))
                    {
                        if prev_idx == sort_idx && prev_json == json_str {
                            continue;
                        }
                    }
                    if is_fts_entity_kind(kind) {
                        dirty_fts = true;
                    }
                    stmt_ent
                        .execute(params![company_id, *kind, id, sort_idx, json_str])
                        .map_err(|e| format!("Failed writing {kind}: {e}"))?;
                }
            }
        }
    }

    if !existing_entities.is_empty() {
        let mut stmt_del_ent = tx
            .prepare_cached("DELETE FROM entities WHERE company_id = ?1 AND kind = ?2 AND id = ?3")
            .map_err(|e| e.to_string())?;
        for (kind, id) in existing_entities.into_keys() {
            if is_fts_entity_kind(&kind) {
                dirty_fts = true;
            }
            stmt_del_ent
                .execute(params![company_id, kind, id])
                .map_err(|e| format!("Failed deleting stale entity: {e}"))?;
        }
    }

    // Incremental journal diffing: leave unchanged historical journals and their lines untouched.
    let mut existing_journals: HashMap<String, String> = HashMap::new();
    {
        let mut stmt = tx
            .prepare("SELECT id, payload_json FROM journals WHERE company_id = ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![company_id], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;
        for r in rows {
            let (id, payload) = r.map_err(|e| e.to_string())?;
            existing_journals.insert(id, payload);
        }
    }

    {
        let mut stmt_j = tx
            .prepare_cached(
                "INSERT OR REPLACE INTO journals (company_id, id, date, source_type, source_id, description, created_at, payload_json)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            )
            .map_err(|e| e.to_string())?;
        let mut stmt_del_jl = tx
            .prepare_cached("DELETE FROM journal_lines WHERE company_id = ?1 AND journal_id = ?2")
            .map_err(|e| e.to_string())?;
        let mut stmt_jl = tx
            .prepare_cached(
                "INSERT INTO journal_lines (company_id, journal_id, line_id, account_id, debit, credit, memo)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            )
            .map_err(|e| e.to_string())?;

        for (j_idx, j) in journals.iter().enumerate() {
            let mut j_id = str_field(j, "id");
            if j_id.is_empty() {
                j_id = format!("jrn-{j_idx}");
            }
            let j_json = serde_json::to_string(j).map_err(|e| e.to_string())?;
            if let Some(prev_json) = existing_journals.remove(&j_id) {
                if prev_json == j_json {
                    continue;
                }
            }

            let date = str_field(j, "date");
            let source_type = str_field(j, "sourceType");
            let source_id = str_field(j, "sourceId");
            let description = str_field(j, "description");
            let created_at = i64_field(j, "createdAt");
            if matches!(source_type.as_str(), "deposit" | "expense" | "transfer") {
                dirty_fts = true;
            }
            stmt_j
                .execute(params![
                    company_id,
                    j_id,
                    date,
                    source_type,
                    source_id,
                    description,
                    created_at,
                    j_json
                ])
                .map_err(|e| format!("Failed writing journal: {e}"))?;

            stmt_del_jl
                .execute(params![company_id, j_id])
                .map_err(|e| format!("Failed clearing journal lines: {e}"))?;

            if let Some(lines) = j.get("lines").and_then(|v| v.as_array()) {
                for (l_idx, line) in lines.iter().enumerate() {
                    let mut line_id = str_field(line, "id");
                    if line_id.is_empty() {
                        line_id = format!("ln-{l_idx}");
                    }
                    let account_id = str_field(line, "accountId");
                    let debit = i64_field(line, "debit");
                    let credit = i64_field(line, "credit");
                    let memo = str_field(line, "memo");
                    stmt_jl
                        .execute(params![
                            company_id, j_id, line_id, account_id, debit, credit, memo
                        ])
                        .map_err(|e| format!("Failed writing journal line: {e}"))?;
                }
            }
        }
    }

    if !existing_journals.is_empty() {
        dirty_fts = true;
        let mut stmt_del_jl = tx
            .prepare_cached("DELETE FROM journal_lines WHERE company_id = ?1 AND journal_id = ?2")
            .map_err(|e| e.to_string())?;
        let mut stmt_del_j = tx
            .prepare_cached("DELETE FROM journals WHERE company_id = ?1 AND id = ?2")
            .map_err(|e| e.to_string())?;
        for j_id in existing_journals.into_keys() {
            stmt_del_jl
                .execute(params![company_id, j_id])
                .map_err(|e| format!("Failed deleting stale journal lines: {e}"))?;
            stmt_del_j
                .execute(params![company_id, j_id])
                .map_err(|e| format!("Failed deleting stale journal: {e}"))?;
        }
    }

    if dirty_fts {
        tx.execute(
            "DELETE FROM search_fts WHERE company_id = ?1",
            params![company_id],
        )
        .map_err(|e| e.to_string())?;

        // Build lookup maps for denormalized FTS5 records (instant Cmd/Ctrl+K search).
        let mut bank_by_account: HashMap<String, String> = HashMap::new();
        let mut bank_names: HashMap<String, String> = HashMap::new();
        if let Some(banks) = obj.get("banks").and_then(|v| v.as_array()) {
            for b in banks {
                let bid = str_field(b, "id");
                let aid = str_field(b, "accountId");
                let nick = str_field(b, "nickname");
                if !aid.is_empty() && !bid.is_empty() {
                    bank_by_account.insert(aid, bid.clone());
                }
                if !bid.is_empty() {
                    bank_names.insert(bid, nick);
                }
            }
        }
        let mut cust_names: HashMap<String, String> = HashMap::new();
        if let Some(custs) = obj.get("customers").and_then(|v| v.as_array()) {
            for c in custs {
                cust_names.insert(str_field(c, "id"), str_field(c, "name"));
            }
        }
        let mut vend_names: HashMap<String, String> = HashMap::new();
        if let Some(vends) = obj.get("vendors").and_then(|v| v.as_array()) {
            for v in vends {
                vend_names.insert(str_field(v, "id"), str_field(v, "name"));
            }
        }

        let mut stmt_fts = tx
            .prepare_cached(
                "INSERT INTO search_fts (company_id, kind, source_id, date, bank_id, amount, title, subtitle, body)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            )
            .map_err(|e| e.to_string())?;

        if let Some(checks) = obj.get("checks").and_then(|v| v.as_array()) {
            for c in checks {
                let cid = str_field(c, "id");
                let num = str_field(c, "checkNumber");
                let payee = str_field(c, "payee");
                let date = str_field(c, "issueDate");
                let bid = str_field(c, "bankId");
                let amt = i64_field(c, "amount");
                let memo = str_field(c, "memo");
                let bname = bank_names.get(&bid).cloned().unwrap_or_default();
                let title = if payee.is_empty() {
                    format!("Check #{num}")
                } else {
                    payee.clone()
                };
                let subtitle = format!("Check #{num} · {bname} · {date}");
                let body = format!("{num} {payee} {memo} {bname} {date} {}", amt as f64 / 100.0);
                stmt_fts
                    .execute(params![
                        company_id, "check", cid, date, bid, amt, title, subtitle, body
                    ])
                    .map_err(|e| e.to_string())?;
            }
        }

        if let Some(receipts) = obj.get("receipts").and_then(|v| v.as_array()) {
            for r in receipts {
                let rid = str_field(r, "id");
                let num = str_field(r, "number");
                let cnum = str_field(r, "checkNumber");
                let rkind = str_field(r, "kind");
                let line_kind = if rkind == "payment" {
                    "payment"
                } else {
                    "receipt"
                };
                let party = str_field(r, "receivedFrom");
                let date = str_field(r, "date");
                let bid = str_field(r, "bankId");
                let amt = i64_field(r, "amount");
                let memo = str_field(r, "memo");
                let bname = bank_names.get(&bid).cloned().unwrap_or_default();
                let title = if party.is_empty() {
                    num.clone()
                } else {
                    party.clone()
                };
                let subtitle = format!("{num} · {bname} · {date}");
                let body = format!(
                    "{num} {cnum} {party} {memo} {bname} {date} {}",
                    amt as f64 / 100.0
                );
                stmt_fts
                    .execute(params![
                        company_id, line_kind, rid, date, bid, amt, title, subtitle, body
                    ])
                    .map_err(|e| e.to_string())?;
            }
        }

        if let Some(invoices) = obj.get("invoices").and_then(|v| v.as_array()) {
            for inv in invoices {
                let iid = str_field(inv, "id");
                let num = str_field(inv, "number");
                let cname = cust_names
                    .get(&str_field(inv, "customerId"))
                    .cloned()
                    .unwrap_or_default();
                let date = str_field(inv, "date");
                let notes = str_field(inv, "notes");
                let body = format!("{num} {cname} {notes} {date} invoice");
                stmt_fts
                    .execute(params![
                        company_id,
                        "invoice",
                        iid,
                        date,
                        "",
                        0_i64,
                        format!("{num} · {cname}"),
                        format!("Invoice · {date}"),
                        body
                    ])
                    .map_err(|e| e.to_string())?;
            }
        }

        if let Some(bills) = obj.get("bills").and_then(|v| v.as_array()) {
            for bill in bills {
                let bid_doc = str_field(bill, "id");
                let num = str_field(bill, "number");
                let vname = vend_names
                    .get(&str_field(bill, "vendorId"))
                    .cloned()
                    .unwrap_or_default();
                let date = str_field(bill, "date");
                let amt = i64_field(bill, "amount");
                let memo = str_field(bill, "memo");
                let body = format!("{num} {vname} {memo} {date} bill {}", amt as f64 / 100.0);
                stmt_fts
                    .execute(params![
                        company_id,
                        "bill",
                        bid_doc,
                        date,
                        "",
                        amt,
                        format!("{num} · {vname}"),
                        format!("Bill · {date}"),
                        body
                    ])
                    .map_err(|e| e.to_string())?;

                if let Some(pays) = bill.get("payments").and_then(|v| v.as_array()) {
                    for p in pays {
                        let pid = str_field(p, "id");
                        let pdate = str_field(p, "date");
                        let pbank = str_field(p, "bankId");
                        let pamt = i64_field(p, "amount");
                        let bname = bank_names.get(&pbank).cloned().unwrap_or_default();
                        stmt_fts
                            .execute(params![
                                company_id,
                                "bill-payment",
                                pid,
                                pdate,
                                pbank,
                                pamt,
                                vname,
                                format!("Bill {num} payment · {bname} · {pdate}"),
                                format!(
                                    "Bill {num} {vname} {bname} {pdate} {}",
                                    pamt as f64 / 100.0
                                )
                            ])
                            .map_err(|e| e.to_string())?;
                    }
                }
            }
        }

        for j in &journals {
            let stype = str_field(j, "sourceType");
            if stype != "deposit" && stype != "expense" && stype != "transfer" {
                continue;
            }
            let jid = str_field(j, "id");
            let date = str_field(j, "date");
            let desc = str_field(j, "description");
            let mut bank_id = String::new();
            let mut amt: i64 = 0;
            if let Some(lines) = j.get("lines").and_then(|v| v.as_array()) {
                for l in lines {
                    let d = i64_field(l, "debit");
                    let c = i64_field(l, "credit");
                    amt += d;
                    let aid = str_field(l, "accountId");
                    if bank_id.is_empty() {
                        if let Some(found) = bank_by_account.get(&aid) {
                            if (stype == "transfer" && c > 0) || stype != "transfer" {
                                bank_id = found.clone();
                            }
                        }
                    }
                }
            }
            let bname = bank_names.get(&bank_id).cloned().unwrap_or_default();
            let body = format!("{desc} {stype} {bname} {date} {}", amt as f64 / 100.0);
            stmt_fts
                .execute(params![
                    company_id,
                    stype,
                    jid,
                    date,
                    bank_id,
                    amt,
                    desc,
                    format!("{stype} · {bname} · {date}"),
                    body
                ])
                .map_err(|e| e.to_string())?;
        }
    }

    tx.commit()
        .map_err(|e| format!("Failed committing SQLite transaction: {e}"))?;

    let journal_count: u64 = conn
        .query_row("SELECT COUNT(*) FROM journals", [], |r| r.get(0))
        .unwrap_or(0);
    let fts_count: u64 = conn
        .query_row("SELECT COUNT(*) FROM search_fts", [], |r| r.get(0))
        .unwrap_or(0);

    Ok(SaveMetrics {
        saved_at: now as u64,
        elapsed_ms: (started.elapsed().as_secs_f64() * 100.0).round() / 100.0,
        size_bytes: db_path.map(db_file_size).unwrap_or(0),
        journal_count,
        fts_count,
    })
}

/// Applies a structural company delta inside a single IMMEDIATE SQLite transaction,
/// updating only touched entities/journals and incrementally patching only affected FTS5 rows.
pub fn save_company_delta_tx(
    conn: &mut Connection,
    company_id: &str,
    sort_order: i64,
    delta: &Value,
    db_path: Option<&Path>,
) -> Result<SaveMetrics, String> {
    let started = Instant::now();
    let obj = delta
        .as_object()
        .ok_or_else(|| "Company delta payload must be a JSON object".to_string())?;

    let journal_upserts = obj
        .get("journalUpserts")
        .and_then(|v| v.as_array())
        .cloned()
        .unwrap_or_default();
    for j in &journal_upserts {
        verify_journal_balance(j)?;
    }

    let now = now_epoch_ms() as i64;
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| format!("Failed starting transaction: {e}"))?;

    let exists: i64 = tx
        .query_row(
            "SELECT EXISTS(SELECT 1 FROM companies WHERE id = ?1)",
            params![company_id],
            |r| r.get(0),
        )
        .unwrap_or(0);
    if exists != 1 {
        return Err("COMPANY_NOT_FOUND".to_string());
    }

    // Update company-level JSON columns only when included in delta.
    if let Some(settings) = obj.get("settings") {
        let name = settings
            .get("companyName")
            .and_then(|v| v.as_str())
            .unwrap_or("Company")
            .to_string();
        let settings_json = serde_json::to_string(settings).map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE companies SET name = ?1, sort_order = ?2, settings_json = ?3, updated_at = ?4 WHERE id = ?5",
            params![name, sort_order, settings_json, now, company_id],
        )
        .map_err(|e| format!("Failed updating company settings: {e}"))?;
    } else {
        tx.execute(
            "UPDATE companies SET sort_order = ?1, updated_at = ?2 WHERE id = ?3",
            params![sort_order, now, company_id],
        )
        .map_err(|e| format!("Failed updating company timestamp: {e}"))?;
    }

    if let Some(next_numbers) = obj.get("nextNumbers") {
        let json_str = serde_json::to_string(next_numbers).map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE companies SET next_numbers_json = ?1 WHERE id = ?2",
            params![json_str, company_id],
        )
        .map_err(|e| format!("Failed updating nextNumbers: {e}"))?;
    }

    if let Some(register_order) = obj.get("registerOrder") {
        let json_str = serde_json::to_string(register_order).map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE companies SET register_order_json = ?1 WHERE id = ?2",
            params![json_str, company_id],
        )
        .map_err(|e| format!("Failed updating registerOrder: {e}"))?;
    }

    let mut need_full_fts_rebuild = false;
    let mut fts_check_upserts: Vec<Value> = Vec::new();
    let mut fts_receipt_upserts: Vec<Value> = Vec::new();
    let mut fts_invoice_upserts: Vec<Value> = Vec::new();
    let mut fts_bill_upserts: Vec<Value> = Vec::new();
    let mut fts_journal_upserts: Vec<Value> = Vec::new();

    // Entity deletes first (preserving old bill payloads to clean up bill-payment FTS rows).
    if let Some(del_map) = obj.get("entityDeletes").and_then(|v| v.as_object()) {
        for (kind, ids_val) in del_map {
            if !ENTITY_KINDS.contains(&kind.as_str()) {
                continue;
            }
            let Some(ids) = ids_val.as_array() else {
                continue;
            };
            if is_fts_lookup_kind(kind) && !ids.is_empty() {
                need_full_fts_rebuild = true;
            }
            for id_val in ids {
                let Some(id) = id_val.as_str() else {
                    continue;
                };
                if kind == "bills" && !need_full_fts_rebuild {
                    let old_payload: Option<String> = tx
                        .query_row(
                            "SELECT payload_json FROM entities WHERE company_id = ?1 AND kind = 'bills' AND id = ?2",
                            params![company_id, id],
                            |r| r.get(0),
                        )
                        .ok();
                    delete_bill_fts_from_payload(&tx, company_id, id, old_payload.as_deref())?;
                } else if !need_full_fts_rebuild {
                    match kind.as_str() {
                        "checks" => delete_fts_row(&tx, company_id, "check", id)?,
                        "receipts" => delete_fts_source_any_kind(
                            &tx,
                            company_id,
                            id,
                            &["receipt", "payment"],
                        )?,
                        "invoices" => delete_fts_row(&tx, company_id, "invoice", id)?,
                        _ => {}
                    }
                }
                let mut stmt_del = tx
                    .prepare_cached(
                        "DELETE FROM entities WHERE company_id = ?1 AND kind = ?2 AND id = ?3",
                    )
                    .map_err(|e| e.to_string())?;
                stmt_del
                    .execute(params![company_id, kind, id])
                    .map_err(|e| format!("Failed deleting entity {kind}/{id}: {e}"))?;
            }
        }
    }

    // Entity upserts.
    if let Some(up_map) = obj.get("entityUpserts").and_then(|v| v.as_object()) {
        for (kind, entries_val) in up_map {
            if !ENTITY_KINDS.contains(&kind.as_str()) {
                continue;
            }
            let Some(entries) = entries_val.as_array() else {
                continue;
            };
            if is_fts_lookup_kind(kind) && !entries.is_empty() {
                need_full_fts_rebuild = true;
            }
            for entry in entries {
                let sort_idx = i64_field(entry, "sortIdx");
                let Some(item) = entry.get("item") else {
                    continue;
                };
                let mut id = str_field(item, "id");
                if id.is_empty() {
                    id = format!("{kind}-{sort_idx}");
                }
                if kind == "bills" && !need_full_fts_rebuild {
                    let old_payload: Option<String> = tx
                        .query_row(
                            "SELECT payload_json FROM entities WHERE company_id = ?1 AND kind = 'bills' AND id = ?2",
                            params![company_id, id],
                            |r| r.get(0),
                        )
                        .ok();
                    delete_bill_fts_from_payload(&tx, company_id, &id, old_payload.as_deref())?;
                } else if !need_full_fts_rebuild {
                    match kind.as_str() {
                        "checks" => delete_fts_row(&tx, company_id, "check", &id)?,
                        "receipts" => delete_fts_source_any_kind(
                            &tx,
                            company_id,
                            &id,
                            &["receipt", "payment"],
                        )?,
                        "invoices" => delete_fts_row(&tx, company_id, "invoice", &id)?,
                        _ => {}
                    }
                }
                let json_str = serde_json::to_string(item).map_err(|e| e.to_string())?;
                let mut stmt_ent = tx
                    .prepare_cached(
                        "INSERT OR REPLACE INTO entities (company_id, kind, id, sort_idx, payload_json)
                         VALUES (?1, ?2, ?3, ?4, ?5)",
                    )
                    .map_err(|e| e.to_string())?;
                stmt_ent
                    .execute(params![company_id, kind, id, sort_idx, json_str])
                    .map_err(|e| format!("Failed upserting entity {kind}/{id}: {e}"))?;

                if !need_full_fts_rebuild {
                    match kind.as_str() {
                        "checks" => fts_check_upserts.push(item.clone()),
                        "receipts" => fts_receipt_upserts.push(item.clone()),
                        "invoices" => fts_invoice_upserts.push(item.clone()),
                        "bills" => fts_bill_upserts.push(item.clone()),
                        _ => {}
                    }
                }
            }
        }
    }

    // Journal deletes.
    if let Some(j_deletes) = obj.get("journalDeletes").and_then(|v| v.as_array()) {
        for id_val in j_deletes {
            let Some(j_id) = id_val.as_str() else {
                continue;
            };
            if !need_full_fts_rebuild {
                delete_fts_source_any_kind(
                    &tx,
                    company_id,
                    j_id,
                    &["deposit", "expense", "transfer"],
                )?;
            }
            let mut stmt_del_jl = tx
                .prepare_cached(
                    "DELETE FROM journal_lines WHERE company_id = ?1 AND journal_id = ?2",
                )
                .map_err(|e| e.to_string())?;
            let mut stmt_del_j = tx
                .prepare_cached("DELETE FROM journals WHERE company_id = ?1 AND id = ?2")
                .map_err(|e| e.to_string())?;
            stmt_del_jl
                .execute(params![company_id, j_id])
                .map_err(|e| format!("Failed deleting journal lines {j_id}: {e}"))?;
            stmt_del_j
                .execute(params![company_id, j_id])
                .map_err(|e| format!("Failed deleting journal {j_id}: {e}"))?;
        }
    }

    // Journal upserts.
    if !journal_upserts.is_empty() {
        for (j_idx, j) in journal_upserts.iter().enumerate() {
            let mut j_id = str_field(j, "id");
            if j_id.is_empty() {
                j_id = format!("jrn-{j_idx}");
            }
            let date = str_field(j, "date");
            let source_type = str_field(j, "sourceType");
            let source_id = str_field(j, "sourceId");
            let description = str_field(j, "description");
            let created_at = i64_field(j, "createdAt");
            let j_json = serde_json::to_string(j).map_err(|e| e.to_string())?;

            {
                let mut stmt_j = tx
                    .prepare_cached(
                        "INSERT OR REPLACE INTO journals (company_id, id, date, source_type, source_id, description, created_at, payload_json)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                    )
                    .map_err(|e| e.to_string())?;
                stmt_j
                    .execute(params![
                        company_id,
                        j_id,
                        date,
                        source_type,
                        source_id,
                        description,
                        created_at,
                        j_json
                    ])
                    .map_err(|e| format!("Failed upserting journal {j_id}: {e}"))?;
            }

            {
                let mut stmt_del_jl = tx
                    .prepare_cached(
                        "DELETE FROM journal_lines WHERE company_id = ?1 AND journal_id = ?2",
                    )
                    .map_err(|e| e.to_string())?;
                stmt_del_jl
                    .execute(params![company_id, j_id])
                    .map_err(|e| format!("Failed clearing journal lines {j_id}: {e}"))?;
            }

            if let Some(lines) = j.get("lines").and_then(|v| v.as_array()) {
                let mut stmt_jl = tx
                    .prepare_cached(
                        "INSERT INTO journal_lines (company_id, journal_id, line_id, account_id, debit, credit, memo)
                         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                    )
                    .map_err(|e| e.to_string())?;
                for (l_idx, line) in lines.iter().enumerate() {
                    let mut line_id = str_field(line, "id");
                    if line_id.is_empty() {
                        line_id = format!("ln-{l_idx}");
                    }
                    stmt_jl
                        .execute(params![
                            company_id,
                            j_id,
                            line_id,
                            str_field(line, "accountId"),
                            i64_field(line, "debit"),
                            i64_field(line, "credit"),
                            str_field(line, "memo"),
                        ])
                        .map_err(|e| format!("Failed writing journal line: {e}"))?;
                }
            }

            if !need_full_fts_rebuild {
                delete_fts_source_any_kind(
                    &tx,
                    company_id,
                    &j_id,
                    &["deposit", "expense", "transfer"],
                )?;
                if matches!(source_type.as_str(), "deposit" | "expense" | "transfer") {
                    fts_journal_upserts.push(j.clone());
                }
            }
        }
    }

    // Apply incremental FTS5 updates (or full rebuild only if bank/customer/vendor lookups changed).
    if need_full_fts_rebuild {
        rebuild_company_fts_from_db(&tx, company_id)?;
    } else if !fts_check_upserts.is_empty()
        || !fts_receipt_upserts.is_empty()
        || !fts_invoice_upserts.is_empty()
        || !fts_bill_upserts.is_empty()
        || !fts_journal_upserts.is_empty()
    {
        let lookups = load_fts_lookups(&tx, company_id)?;
        let mut stmt_fts = tx
            .prepare_cached(
                "INSERT INTO search_fts (company_id, kind, source_id, date, bank_id, amount, title, subtitle, body)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
            )
            .map_err(|e| e.to_string())?;
        for c in &fts_check_upserts {
            insert_fts_check(&mut stmt_fts, company_id, c, &lookups)?;
        }
        for r in &fts_receipt_upserts {
            insert_fts_receipt(&mut stmt_fts, company_id, r, &lookups)?;
        }
        for inv in &fts_invoice_upserts {
            insert_fts_invoice(&mut stmt_fts, company_id, inv, &lookups)?;
        }
        for b in &fts_bill_upserts {
            insert_fts_bill(&mut stmt_fts, company_id, b, &lookups)?;
        }
        for j in &fts_journal_upserts {
            insert_fts_journal(&mut stmt_fts, company_id, j, &lookups)?;
        }
    }

    tx.commit()
        .map_err(|e| format!("Failed committing SQLite delta transaction: {e}"))?;

    let journal_count: u64 = conn
        .query_row("SELECT COUNT(*) FROM journals", [], |r| r.get(0))
        .unwrap_or(0);
    let fts_count: u64 = conn
        .query_row("SELECT COUNT(*) FROM search_fts", [], |r| r.get(0))
        .unwrap_or(0);

    Ok(SaveMetrics {
        saved_at: now as u64,
        elapsed_ms: (started.elapsed().as_secs_f64() * 100.0).round() / 100.0,
        size_bytes: db_path.map(db_file_size).unwrap_or(0),
        journal_count,
        fts_count,
    })
}

pub fn checkpoint_wal_tx(
    conn: &Connection,
    db_path: Option<&Path>,
) -> Result<CheckpointMetrics, String> {
    let started = Instant::now();
    let (busy, log_frames, checkpointed_frames): (i64, i64, i64) = conn
        .query_row("PRAGMA wal_checkpoint(TRUNCATE)", [], |r| {
            Ok((r.get(0)?, r.get(1)?, r.get(2)?))
        })
        .unwrap_or((0, 0, 0));
    let _ = conn.execute_batch("PRAGMA optimize;");
    Ok(CheckpointMetrics {
        busy,
        log_frames,
        checkpointed_frames,
        size_bytes: db_path.map(db_file_size).unwrap_or(0),
        elapsed_ms: (started.elapsed().as_secs_f64() * 100.0).round() / 100.0,
    })
}

pub fn save_workspace_meta_tx(
    conn: &mut Connection,
    company_order: &[String],
    active_company_id: &str,
) -> Result<(), String> {
    let tx = conn
        .transaction_with_behavior(TransactionBehavior::Immediate)
        .map_err(|e| e.to_string())?;

    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('company_order', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![serde_json::to_string(company_order).map_err(|e| e.to_string())?],
    )
    .map_err(|e| e.to_string())?;

    tx.execute(
        "INSERT INTO meta (key, value) VALUES ('active_company_id', ?1)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![active_company_id],
    )
    .map_err(|e| e.to_string())?;

    for (idx, cid) in company_order.iter().enumerate() {
        tx.execute(
            "UPDATE companies SET sort_order = ?1 WHERE id = ?2",
            params![idx as i64, cid],
        )
        .map_err(|e| e.to_string())?;
    }

    let existing_ids: Vec<String> = {
        let mut stmt = tx
            .prepare("SELECT id FROM companies")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        rows.filter_map(Result::ok).collect()
    };

    for cid in existing_ids {
        if !company_order.iter().any(|keep| keep == &cid) {
            tx.execute("DELETE FROM search_fts WHERE company_id = ?1", params![cid])
                .map_err(|e| e.to_string())?;
            tx.execute("DELETE FROM companies WHERE id = ?1", params![cid])
                .map_err(|e| e.to_string())?;
        }
    }

    tx.commit().map_err(|e| e.to_string())?;
    Ok(())
}

pub fn load_workspace_tx(conn: &Connection) -> Result<Option<WorkspaceSnapshot>, String> {
    let mut comp_rows: Vec<(String, String, String, String)> = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT id, settings_json, next_numbers_json, register_order_json
                 FROM companies ORDER BY sort_order ASC, id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                    row.get::<_, String>(3)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        for r in rows {
            comp_rows.push(r.map_err(|e| e.to_string())?);
        }
    }

    if comp_rows.is_empty() {
        return Ok(None);
    }

    let mut companies: HashMap<String, Value> = HashMap::new();
    let mut default_order = Vec::new();

    for (cid, settings_json, next_numbers_json, register_order_json) in comp_rows {
        default_order.push(cid.clone());
        let mut map = Map::new();
        map.insert(
            "settings".to_string(),
            serde_json::from_str(&settings_json).unwrap_or_else(|_| json!({})),
        );
        map.insert(
            "nextNumbers".to_string(),
            serde_json::from_str(&next_numbers_json).unwrap_or_else(|_| json!({})),
        );
        map.insert(
            "registerOrder".to_string(),
            serde_json::from_str(&register_order_json).unwrap_or_else(|_| json!({})),
        );
        for kind in ENTITY_KINDS {
            map.insert((*kind).to_string(), Value::Array(Vec::new()));
        }
        map.insert("journals".to_string(), Value::Array(Vec::new()));

        let mut stmt_ent = conn
            .prepare(
                "SELECT kind, payload_json FROM entities WHERE company_id = ?1 ORDER BY kind ASC, sort_idx ASC",
            )
            .map_err(|e| e.to_string())?;
        let ent_rows = stmt_ent
            .query_map(params![cid], |row| {
                Ok((row.get::<_, String>(0)?, row.get::<_, String>(1)?))
            })
            .map_err(|e| e.to_string())?;
        for er in ent_rows {
            let (kind, payload) = er.map_err(|e| e.to_string())?;
            if let Ok(val) = serde_json::from_str::<Value>(&payload) {
                if let Some(Value::Array(arr)) = map.get_mut(&kind) {
                    arr.push(val);
                }
            }
        }

        let mut stmt_j = conn
            .prepare("SELECT payload_json FROM journals WHERE company_id = ?1 ORDER BY rowid ASC")
            .map_err(|e| e.to_string())?;
        let j_rows = stmt_j
            .query_map(params![cid], |row| row.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        for jr in j_rows {
            let payload = jr.map_err(|e| e.to_string())?;
            if let Ok(val) = serde_json::from_str::<Value>(&payload) {
                if let Some(Value::Array(arr)) = map.get_mut("journals") {
                    arr.push(val);
                }
            }
        }

        companies.insert(cid, Value::Object(map));
    }

    let stored_order: Option<Vec<String>> = conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'company_order'",
            [],
            |row| row.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| serde_json::from_str(&s).ok());

    let mut company_order: Vec<String> = stored_order
        .unwrap_or_else(|| default_order.clone())
        .into_iter()
        .filter(|id| companies.contains_key(id))
        .collect();
    for id in default_order {
        if !company_order.contains(&id) {
            company_order.push(id);
        }
    }

    let stored_active: String = conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'active_company_id'",
            [],
            |row| row.get::<_, String>(0),
        )
        .unwrap_or_default();
    let active_company_id = if companies.contains_key(&stored_active) {
        stored_active
    } else {
        company_order.first().cloned().unwrap_or_default()
    };

    Ok(Some(WorkspaceSnapshot {
        companies,
        company_order,
        active_company_id,
    }))
}

pub fn search_fts_tx(
    conn: &Connection,
    company_id: &str,
    query: &str,
    kind: &str,
    bank_id: &str,
    limit: u32,
) -> Result<Vec<SearchHit>, String> {
    let Some(fts_query) = build_fts_query(query) else {
        return Ok(Vec::new());
    };
    let cap = limit.clamp(1, 200) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT kind, source_id, date, bank_id, amount, title, subtitle
             FROM search_fts
             WHERE company_id = ?1
               AND search_fts MATCH ?2
               AND (?3 = '' OR ?3 = 'all' OR kind = ?3)
               AND (?4 = '' OR ?4 = 'all' OR bank_id = ?4)
             ORDER BY rank, date DESC
             LIMIT ?5",
        )
        .map_err(|e| format!("FTS query failed: {e}"))?;

    let rows = stmt
        .query_map(params![company_id, fts_query, kind, bank_id, cap], |row| {
            Ok(SearchHit {
                kind: row.get(0)?,
                source_id: row.get(1)?,
                date: row.get(2)?,
                bank_id: row.get(3)?,
                amount: row.get(4)?,
                title: row.get(5)?,
                subtitle: row.get(6)?,
            })
        })
        .map_err(|e| format!("FTS read failed: {e}"))?;

    let mut out = Vec::new();
    for r in rows {
        out.push(r.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

pub fn page_journals_tx(
    conn: &Connection,
    company_id: &str,
    cursor_date: &str,
    cursor_id: &str,
    date_from: &str,
    date_to: &str,
    limit: u32,
) -> Result<JournalPage, String> {
    let page_size = limit.clamp(1, 500) as usize;
    let fetch_limit = (page_size + 1) as i64;
    let mut stmt = conn
        .prepare(
            "SELECT date, id, payload_json
             FROM journals
             WHERE company_id = ?1
               AND (?2 = '' OR date >= ?2)
               AND (?3 = '' OR date <= ?3)
               AND (?4 = '' OR date < ?4 OR (date = ?4 AND id < ?5))
             ORDER BY date DESC, id DESC
             LIMIT ?6",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map(
            params![
                company_id,
                date_from,
                date_to,
                cursor_date,
                cursor_id,
                fetch_limit
            ],
            |row| {
                Ok((
                    row.get::<_, String>(0)?,
                    row.get::<_, String>(1)?,
                    row.get::<_, String>(2)?,
                ))
            },
        )
        .map_err(|e| e.to_string())?;

    let mut items = Vec::new();
    let mut last_date: Option<String> = None;
    let mut last_id: Option<String> = None;
    let mut has_more = false;

    for (idx, row_res) in rows.enumerate() {
        let (date, id, payload) = row_res.map_err(|e| e.to_string())?;
        if idx >= page_size {
            has_more = true;
            break;
        }
        if let Ok(val) = serde_json::from_str::<Value>(&payload) {
            last_date = Some(date);
            last_id = Some(id);
            items.push(val);
        }
    }

    Ok(JournalPage {
        items,
        next_cursor_date: if has_more { last_date } else { None },
        next_cursor_id: if has_more { last_id } else { None },
        has_more,
    })
}

pub fn query_info(conn: &Connection, path: &Path) -> DbInfo {
    let wal_mode: String = conn
        .query_row("PRAGMA journal_mode", [], |r| r.get(0))
        .unwrap_or_else(|_| "unknown".to_string());
    let company_count: u64 = conn
        .query_row("SELECT COUNT(*) FROM companies", [], |r| r.get(0))
        .unwrap_or(0);
    let journal_count: u64 = conn
        .query_row("SELECT COUNT(*) FROM journals", [], |r| r.get(0))
        .unwrap_or(0);
    let fts_count: u64 = conn
        .query_row("SELECT COUNT(*) FROM search_fts", [], |r| r.get(0))
        .unwrap_or(0);
    let schema_version: u32 = conn
        .query_row(
            "SELECT value FROM meta WHERE key = 'schema_version'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(1);

    DbInfo {
        engine: "sqlite-wal".to_string(),
        path: path.display().to_string(),
        size_bytes: db_file_size(path),
        wal_mode,
        company_count,
        journal_count,
        fts_count,
        schema_version,
    }
}

#[tauri::command]
pub async fn db_info(state: tauri::State<'_, DbState>) -> Result<DbInfo, String> {
    let conn = state.conn.clone();
    let path = state.path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = conn.lock().map_err(|_| "DB lock poisoned".to_string())?;
        Ok(query_info(&guard, &path))
    })
    .await
    .map_err(|e| format!("DB task join error: {e}"))?
}

#[tauri::command]
pub async fn db_load_workspace(
    state: tauri::State<'_, DbState>,
) -> Result<Option<WorkspaceSnapshot>, String> {
    let conn = state.conn.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = conn.lock().map_err(|_| "DB lock poisoned".to_string())?;
        load_workspace_tx(&guard)
    })
    .await
    .map_err(|e| format!("DB task join error: {e}"))?
}

#[tauri::command]
pub async fn db_save_company(
    state: tauri::State<'_, DbState>,
    company_id: String,
    sort_order: i64,
    company_json: String,
) -> Result<SaveMetrics, String> {
    let conn = state.conn.clone();
    let path = state.path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let value: Value = serde_json::from_str(&company_json)
            .map_err(|e| format!("Invalid company JSON: {e}"))?;
        let mut guard = conn.lock().map_err(|_| "DB lock poisoned".to_string())?;
        save_company_tx(&mut guard, &company_id, sort_order, &value, Some(&path))
    })
    .await
    .map_err(|e| format!("DB task join error: {e}"))?
}

#[tauri::command]
pub async fn db_save_company_delta(
    state: tauri::State<'_, DbState>,
    company_id: String,
    sort_order: i64,
    delta_json: String,
) -> Result<SaveMetrics, String> {
    let conn = state.conn.clone();
    let path = state.path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let value: Value =
            serde_json::from_str(&delta_json).map_err(|e| format!("Invalid delta JSON: {e}"))?;
        let mut guard = conn.lock().map_err(|_| "DB lock poisoned".to_string())?;
        save_company_delta_tx(&mut guard, &company_id, sort_order, &value, Some(&path))
    })
    .await
    .map_err(|e| format!("DB task join error: {e}"))?
}

#[tauri::command]
pub async fn db_checkpoint(state: tauri::State<'_, DbState>) -> Result<CheckpointMetrics, String> {
    let conn = state.conn.clone();
    let path = state.path.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = conn.lock().map_err(|_| "DB lock poisoned".to_string())?;
        checkpoint_wal_tx(&guard, Some(&path))
    })
    .await
    .map_err(|e| format!("DB task join error: {e}"))?
}

#[tauri::command]
pub async fn db_save_workspace_meta(
    state: tauri::State<'_, DbState>,
    company_order: Vec<String>,
    active_company_id: String,
) -> Result<(), String> {
    let conn = state.conn.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let mut guard = conn.lock().map_err(|_| "DB lock poisoned".to_string())?;
        save_workspace_meta_tx(&mut guard, &company_order, &active_company_id)
    })
    .await
    .map_err(|e| format!("DB task join error: {e}"))?
}

#[tauri::command]
pub async fn db_search_fts(
    state: tauri::State<'_, DbState>,
    company_id: String,
    query: String,
    kind: String,
    bank_id: String,
    limit: u32,
) -> Result<Vec<SearchHit>, String> {
    let conn = state.conn.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = conn.lock().map_err(|_| "DB lock poisoned".to_string())?;
        search_fts_tx(&guard, &company_id, &query, &kind, &bank_id, limit)
    })
    .await
    .map_err(|e| format!("DB task join error: {e}"))?
}

#[tauri::command]
pub async fn db_page_journals(
    state: tauri::State<'_, DbState>,
    company_id: String,
    cursor_date: String,
    cursor_id: String,
    date_from: String,
    date_to: String,
    limit: u32,
) -> Result<JournalPage, String> {
    let conn = state.conn.clone();
    tauri::async_runtime::spawn_blocking(move || {
        let guard = conn.lock().map_err(|_| "DB lock poisoned".to_string())?;
        page_journals_tx(
            &guard,
            &company_id,
            &cursor_date,
            &cursor_id,
            &date_from,
            &date_to,
            limit,
        )
    })
    .await
    .map_err(|e| format!("DB task join error: {e}"))?
}

#[cfg(test)]
mod tests {
    use super::*;

    fn mem_db() -> Connection {
        let conn = Connection::open_in_memory().expect("in-memory sqlite");
        init_schema(&conn).expect("schema");
        conn
    }

    fn sample_company() -> Value {
        json!({
            "settings": { "companyName": "Acme Corp", "currency": "PHP" },
            "nextNumbers": { "invoice": 1002 },
            "registerOrder": {},
            "banks": [
                { "id": "b1", "nickname": "BPI Main", "accountId": "acc-b1", "openingBalance": 100000 }
            ],
            "accounts": [
                { "id": "acc-b1", "code": "1000", "name": "BPI Main", "type": "asset", "bankId": "b1" },
                { "id": "acc-exp", "code": "5100", "name": "Utilities", "type": "expense" }
            ],
            "customers": [],
            "vendors": [{ "id": "v1", "name": "Meralco" }],
            "employees": [],
            "invoices": [],
            "bills": [],
            "receipts": [],
            "checks": [
                {
                    "id": "chk-1",
                    "checkNumber": "CHK-889A",
                    "payee": "Meralco",
                    "bankId": "b1",
                    "accountId": "acc-exp",
                    "amount": 25000,
                    "issueDate": "2026-11-15",
                    "postDate": "2026-11-15",
                    "memo": "November power",
                    "status": "pending",
                    "recon": "pending"
                }
            ],
            "budgetItems": [],
            "recurrences": [],
            "reconHistory": [],
            "closeHistory": [],
            "audit": [],
            "journals": [
                {
                    "id": "j-1",
                    "date": "2026-11-10",
                    "description": "Office rent",
                    "sourceType": "expense",
                    "sourceId": "j-1",
                    "createdAt": 1000,
                    "lines": [
                        { "id": "l1", "accountId": "acc-exp", "debit": 50000, "credit": 0, "memo": "Rent" },
                        { "id": "l2", "accountId": "acc-b1", "debit": 0, "credit": 50000, "memo": "" }
                    ]
                },
                {
                    "id": "j-2",
                    "date": "2026-11-15",
                    "description": "Check CHK-889A — Meralco",
                    "sourceType": "check",
                    "sourceId": "chk-1",
                    "createdAt": 2000,
                    "lines": [
                        { "id": "l3", "accountId": "acc-exp", "debit": 25000, "credit": 0, "memo": "Power" },
                        { "id": "l4", "accountId": "acc-b1", "debit": 0, "credit": 25000, "memo": "" }
                    ]
                },
                {
                    "id": "j-3",
                    "date": "2026-11-20",
                    "description": "Client deposit",
                    "sourceType": "deposit",
                    "sourceId": "j-3",
                    "createdAt": 3000,
                    "lines": [
                        { "id": "l5", "accountId": "acc-b1", "debit": 90000, "credit": 0, "memo": "" },
                        { "id": "l6", "accountId": "acc-exp", "debit": 0, "credit": 90000, "memo": "" }
                    ]
                }
            ]
        })
    }

    #[test]
    fn roundtrip_fts5_and_keyset_pagination() {
        let mut conn = mem_db();
        let company = sample_company();
        let metrics = save_company_tx(&mut conn, "c1", 0, &company, None).expect("save company");
        assert_eq!(metrics.journal_count, 3);
        assert!(metrics.fts_count >= 3);

        save_workspace_meta_tx(&mut conn, &["c1".to_string()], "c1").expect("meta");
        let snap = load_workspace_tx(&conn).expect("load").expect("non-empty");
        assert_eq!(snap.active_company_id, "c1");
        assert_eq!(snap.company_order, vec!["c1"]);
        let loaded_c1 = snap.companies.get("c1").expect("c1 present");
        assert_eq!(loaded_c1["checks"].as_array().expect("checks").len(), 1);

        let hits = search_fts_tx(&conn, "c1", "CHK-889", "all", "all", 20).expect("fts search");
        assert_eq!(hits.len(), 1);
        assert_eq!(hits[0].source_id, "chk-1");

        // Punctuation inside FTS5 query must never fail SQL parsing.
        let safe_hits = search_fts_tx(&conn, "c1", "\"meralco\" (november)*", "all", "all", 20)
            .expect("sanitized");
        assert_eq!(safe_hits.len(), 1);

        let p1 = page_journals_tx(&conn, "c1", "", "", "", "", 2).expect("page 1");
        assert_eq!(p1.items.len(), 2);
        assert!(p1.has_more);
        assert_eq!(p1.items[0]["id"], "j-3");
        assert_eq!(p1.items[1]["id"], "j-2");

        let p2 = page_journals_tx(
            &conn,
            "c1",
            p1.next_cursor_date.as_deref().unwrap_or(""),
            p1.next_cursor_id.as_deref().unwrap_or(""),
            "",
            "",
            2,
        )
        .expect("page 2");
        assert_eq!(p2.items.len(), 1);
        assert!(!p2.has_more);
        assert_eq!(p2.items[0]["id"], "j-1");
    }

    #[test]
    fn rejects_unbalanced_journal_before_commit() {
        let mut conn = mem_db();
        let bad = json!({
            "settings": { "companyName": "Bad Corp" },
            "journals": [{
                "id": "j-bad",
                "date": "2026-11-01",
                "sourceType": "expense",
                "sourceId": "j-bad",
                "description": "Broken",
                "lines": [
                    { "id": "l1", "accountId": "a1", "debit": 1000, "credit": 0, "memo": "" }
                ]
            }]
        });
        let err =
            save_company_tx(&mut conn, "c-bad", 0, &bad, None).expect_err("must reject unbalanced");
        assert!(err.contains("Unbalanced journal"));
    }

    #[test]
    fn incremental_save_updates_only_changed_rows_and_preserves_fts() {
        let mut conn = mem_db();
        let mut company = sample_company();
        save_company_tx(&mut conn, "c1", 0, &company, None).expect("initial save");

        // Mutate check payee, update j-2, drop j-1, keep j-3 untouched.
        company["checks"][0]["payee"] = json!("PLDT Fiber");
        company["journals"] = json!([
            {
                "id": "j-2",
                "date": "2026-11-16",
                "description": "Check CHK-889A — PLDT Fiber",
                "sourceType": "check",
                "sourceId": "chk-1",
                "createdAt": 2000,
                "lines": [
                    { "id": "l3", "accountId": "acc-exp", "debit": 25000, "credit": 0, "memo": "Internet" },
                    { "id": "l4", "accountId": "acc-b1", "debit": 0, "credit": 25000, "memo": "" }
                ]
            },
            company["journals"][2].clone()
        ]);

        let metrics =
            save_company_tx(&mut conn, "c1", 0, &company, None).expect("incremental save");
        assert_eq!(metrics.journal_count, 2);

        let hits_old = search_fts_tx(&conn, "c1", "Meralco", "all", "all", 20).expect("old query");
        assert_eq!(hits_old.len(), 0);
        let hits_new = search_fts_tx(&conn, "c1", "PLDT", "all", "all", 20).expect("new query");
        assert_eq!(hits_new.len(), 1);
        assert_eq!(hits_new[0].source_id, "chk-1");

        let p = page_journals_tx(&conn, "c1", "", "", "", "", 10).expect("page after diff");
        assert_eq!(p.items.len(), 2);
        assert_eq!(p.items[0]["id"], "j-3");
        assert_eq!(p.items[1]["id"], "j-2");
    }

    #[test]
    fn delta_save_updates_only_touched_rows_and_patches_fts_incrementally() {
        let mut conn = mem_db();
        let company = sample_company();
        save_company_tx(&mut conn, "c1", 0, &company, None).expect("initial save");

        let delta = json!({
            "entityUpserts": {
                "checks": [
                    {
                        "sortIdx": 0,
                        "item": {
                            "id": "chk-1",
                            "checkNumber": "CHK-889A",
                            "payee": "Globe Fiber",
                            "issueDate": "2026-11-15",
                            "bankId": "b1",
                            "amount": 25000,
                            "memo": "Fiber bill"
                        }
                    }
                ]
            },
            "journalDeletes": ["j-1"],
            "journalUpserts": [
                {
                    "id": "j-4",
                    "date": "2026-11-18",
                    "description": "Direct fiber deposit",
                    "sourceType": "deposit",
                    "sourceId": "j-4",
                    "createdAt": 4000,
                    "lines": [
                        { "id": "l7", "accountId": "acc-b1", "debit": 15000, "credit": 0, "memo": "" },
                        { "id": "l8", "accountId": "acc-exp", "debit": 0, "credit": 15000, "memo": "" }
                    ]
                }
            ]
        });

        let metrics = save_company_delta_tx(&mut conn, "c1", 0, &delta, None).expect("delta save");
        assert_eq!(metrics.journal_count, 3);

        let old_hits = search_fts_tx(&conn, "c1", "Meralco", "all", "all", 20).expect("old query");
        assert_eq!(old_hits.len(), 0);
        let new_hits = search_fts_tx(&conn, "c1", "Globe", "all", "all", 20).expect("new query");
        assert_eq!(new_hits.len(), 1);
        assert_eq!(new_hits[0].source_id, "chk-1");
        let dep_hits =
            search_fts_tx(&conn, "c1", "Direct", "deposit", "b1", 20).expect("dep query");
        assert_eq!(dep_hits.len(), 1);
        assert_eq!(dep_hits[0].source_id, "j-4");

        // Missing company must return COMPANY_NOT_FOUND so JS falls back to full save.
        let err = save_company_delta_tx(&mut conn, "missing-co", 0, &delta, None)
            .expect_err("missing company must error");
        assert!(err.contains("COMPANY_NOT_FOUND"));
    }

    #[test]
    fn checkpoint_wal_succeeds_on_connection() {
        let conn = mem_db();
        let metrics = checkpoint_wal_tx(&conn, None).expect("checkpoint");
        assert_eq!(metrics.busy, 0);
    }
}
