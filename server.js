/**
 * Microservicio de Usuarios (Puerto 3001)
 * Responsabilidad única: gestionar el registro y consulta de usuarios
 * con su propia base de datos independiente (usuarios.db).
 */
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const app = express();
const PORT = 3001;
const DB_PATH = path.join(__dirname, 'usuarios.db');

app.use(cors());
app.use(express.json());

let db;

/**
 * Guarda el estado actual de la base de datos en disco (usuarios.db)
 */
function guardarBaseDatos() {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(DB_PATH, buffer);
}

/**
 * Inicializa SQLite y crea la tabla independiente `usuarios` si no existe
 */
async function inicializarBD() {
  const SQL = await initSqlJs();

  if (fs.existsSync(DB_PATH)) {
    const fileBuffer = fs.readFileSync(DB_PATH);
    db = new SQL.Database(fileBuffer);
  } else {
    db = new SQL.Database();
  }

  db.run(`
    CREATE TABLE IF NOT EXISTS usuarios (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      nombre TEXT NOT NULL,
      correo TEXT NOT NULL UNIQUE,
      activo INTEGER NOT NULL DEFAULT 1,
      creado_en TEXT NOT NULL
    );
  `);

  guardarBaseDatos();
}

/**
 * POST /usuarios
 * Registra un nuevo usuario en la tabla independiente `usuarios`
 */
app.post('/usuarios', (req, res) => {
  try {
    const { nombre, correo } = req.body;

    if (!nombre || !nombre.trim() || !correo || !correo.trim()) {
      return res.status(400).json({
        error: 'Los campos "nombre" y "correo" son obligatorios.'
      });
    }

    const nombreLimpio = nombre.trim();
    const correoLimpio = correo.trim().toLowerCase();
    const creadoEn = new Date().toISOString();

    // Verifica si ya existe un usuario con el mismo correo
    const existente = db.exec(
      'SELECT id FROM usuarios WHERE correo = ?;',
      [correoLimpio]
    );

    if (existente.length > 0 && existente[0].values.length > 0) {
      return res.status(409).json({
        error: 'Ya existe un usuario registrado con ese correo electrónico.'
      });
    }

    db.run(
      'INSERT INTO usuarios (nombre, correo, activo, creado_en) VALUES (?, ?, 1, ?);',
      [nombreLimpio, correoLimpio, creadoEn]
    );
    guardarBaseDatos();

    const ultimo = db.exec('SELECT last_insert_rowid() AS id;');
    const nuevoId = ultimo[0].values[0][0];

    return res.status(201).json({
      mensaje: 'Usuario registrado correctamente.',
      usuario: {
        id: nuevoId,
        nombre: nombreLimpio,
        correo: correoLimpio,
        activo: 1,
        creado_en: creadoEn
      }
    });
  } catch (err) {
    console.error('Error al registrar usuario:', err);
    return res.status(500).json({ error: 'Error interno al registrar el usuario.' });
  }
});

/**
 * GET /usuarios
 * Consulta todos los usuarios registrados
 */
app.get('/usuarios', (req, res) => {
  try {
    const resultado = db.exec(
      'SELECT id, nombre, correo, activo, creado_en FROM usuarios ORDER BY id DESC;'
    );

    if (resultado.length === 0) {
      return res.json([]);
    }

    const columnas = resultado[0].columns;
    const filas = resultado[0].values.map((fila) => {
      const obj = {};
      columnas.forEach((col, idx) => {
        obj[col] = fila[idx];
      });
      return obj;
    });

    return res.json(filas);
  } catch (err) {
    console.error('Error al consultar usuarios:', err);
    return res.status(500).json({ error: 'Error interno al consultar los usuarios.' });
  }
});

/**
 * GET /usuarios/:id
 * Consulta un usuario específico por su ID (usado por el microservicio de Préstamos)
 */
app.get('/usuarios/:id', (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'El ID de usuario debe ser un número válido.' });
    }

    const resultado = db.exec(
      'SELECT id, nombre, correo, activo, creado_en FROM usuarios WHERE id = ?;',
      [id]
    );

    if (resultado.length === 0 || resultado[0].values.length === 0) {
      return res.status(404).json({ error: 'Usuario no encontrado.' });
    }

    const columnas = resultado[0].columns;
    const fila = resultado[0].values[0];
    const usuario = {};
    columnas.forEach((col, idx) => {
      usuario[col] = fila[idx];
    });

    return res.json(usuario);
  } catch (err) {
    console.error('Error al buscar usuario por ID:', err);
    return res.status(500).json({ error: 'Error interno al buscar el usuario.' });
  }
});

inicializarBD()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Microservicio de Usuarios escuchando en http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('No se pudo inicializar la BD de usuarios:', err);
  });