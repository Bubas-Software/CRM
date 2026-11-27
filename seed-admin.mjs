import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { migrate, ensureCompany, pool } from './database.mjs';

const emailPattern = /^[^\s@]+@[^\s@]+\.[^\s@]+$/u;
const email = process.argv[2]?.trim().toLocaleLowerCase('en-US') || '';

function tokenHash(token) {
  return createHash('sha256').update(token).digest();
}

async function main() {
  if (!emailPattern.test(email) || email.length > 254) {
    throw new Error('Uso: npm run admin:create -- administrador@gestivo.com.br');
  }
  await migrate();
  await ensureCompany();
  const client = await pool.connect();
  const activationToken = randomBytes(32).toString('base64url');
  const activationHash = tokenHash(activationToken);
  const appOrigin = new URL(process.env.CRM_PUBLIC_URL || `http://localhost:${process.env.CRM_PORT || 4173}`).origin;
  let created = false;
  try {
    await client.query('BEGIN');
    await client.query("SELECT pg_advisory_xact_lock(hashtext('gestivo-crm-initial-admin'))");
    const existing = await client.query("SELECT id, email, status FROM users WHERE role = 'admin' ORDER BY created_at LIMIT 1 FOR UPDATE");
    if (existing.rowCount) {
      const admin = existing.rows[0];
      if (admin.status !== 'invited' || admin.email !== email) {
        throw new Error('O administrador inicial já foi ativado. Este comando não cria outro administrador.');
      }
      const invitation = await client.query(`UPDATE access_requests
        SET activation_token_hash = $1, activation_expires_at = now() + interval '24 hours', updated_at = now()
        WHERE provisioned_user_id = $2 AND status = 'approved' RETURNING id`, [activationHash, admin.id]);
      if (!invitation.rowCount) throw new Error('O convite inicial não foi encontrado no banco.');
    } else {
      const company = await client.query("SELECT id FROM companies WHERE slug = 'gestivo'");
      const companyId = company.rows[0].id;
      const userId = randomUUID();
      const requestId = randomUUID();
      await client.query(`INSERT INTO users (id, company_id, email, name, role, status)
        VALUES ($1, $2, $3, $4, 'admin', 'invited')`,
      [userId, companyId, email, email.split('@')[0]]);
      await client.query(`INSERT INTO access_requests
        (id, company_id, name, email, status, activation_token_hash, activation_expires_at,
          provisioned_user_id, reviewed_at)
        VALUES ($1, $2, $3, $4, 'approved', $5, now() + interval '24 hours', $6, now())`,
      [requestId, companyId, email.split('@')[0], email, activationHash, userId]);
      created = true;
    }
    await client.query('COMMIT');
  } catch (error) {
    await client.query('ROLLBACK');
    if (error.code === '23505') throw new Error('Este e-mail já possui uma conta no espaço Gestivo.');
    throw error;
  } finally {
    client.release();
    await pool.end();
  }
  console.log(created ? 'O administrador inicial foi registrado diretamente no PostgreSQL.' : 'O link de ativação do administrador foi renovado.');
  console.log('Ative a conta e defina sua senha neste link de uso único, válido por 24 horas:');
  console.log(`${appOrigin}/#activate=${activationToken}`);
}

main().catch(async error => {
  process.stderr.write((error.message || 'Não foi possível preparar o administrador inicial.') + '\n');
  await pool.end();
  process.exitCode = 1;
});
