import dotenv from 'dotenv';
dotenv.config();

// Validación defensiva fail-fast
const requiredVars = ['PG_HOST', 'PG_DATABASE', 'PG_USER', 'MONGO_URI'];
const missingVars = requiredVars.filter(v => !process.env[v]);

if (missingVars.length > 0) {
  console.error(`❌ [ADSO CONFIG] Faltan variables en server/.env: ${missingVars.join(', ')}`);
  console.error('   Copie server/.env.example como server/.env y complete los valores.');
  process.exit(1);
}

// 2. Conversión segura de texto a número (process.env siempre entrega strings)
const toInt = (value, fallback) => {
  const parsed = Number.parseInt(value ?? '', 10);
  return Number.isNaN(parsed) ? fallback : parsed;
};

const nodeEnv = process.env.NODE_ENV || 'development';
export const config = {
  port: parseInt(process.env.PORT || '3000', 10),
  nodeEnv,
  isProduction: nodeEnv === 'production',

  // Sesión 11: las rutas /api/dev/* (sin autenticación) solo existen si se piden
  // EXPLÍCITAMENTE: NODE_ENV=development escrito en .env (no el valor por defecto)
  // y ENABLE_DEV_ROUTES=true. Si falta cualquiera de las dos, quedan apagadas.
  enableDevRoutes: process.env.NODE_ENV === 'development' && process.env.ENABLE_DEV_ROUTES === 'true',

  // Único origen autorizado por CORS (el frontend React de la Semana 4)
  clientUrl: process.env.CLIENT_URL,
  nodeEnv: process.env.NODE_ENV || 'development',
  postgres: {
    host: process.env.PG_HOST || 'localhost',
    port: parseInt(process.env.PG_PORT || '5432', 10),
    database: process.env.PG_DATABASE || 'adso_polyglot_db',
    user: process.env.PG_USER || 'postgres',
    password: process.env.PG_PASSWORD || 'root',
    max: parseInt(process.env.PG_MAX_POOL || '10', 10),
    idleTimeoutMillis: parseInt(process.env.PG_IDLE_TIMEOUT || '30000', 10),
    connectionTimeoutMillis: 5000,                           // No esperar eternamente por una conexión libre
    statement_timeout: 5000,                                 // Ninguna consulta puede tardar más de 5 s
    idle_in_transaction_session_timeout: 10000               // Sesión 11: una transacción abierta y ociosa se corta a los 10 s
  

  },
  mongo: {
    uri: process.env.MONGO_URI || 'mongodb://localhost:27017/adso_polyglot_db'
  }
};