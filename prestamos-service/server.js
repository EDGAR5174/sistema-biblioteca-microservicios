/**
 * Microservicio de Préstamos (Puerto 3003)
 * Responsabilidad única: gestionar préstamos y su historial en base de datos
 * independiente (prestamos.db), validando contra Usuarios (3001) y Libros (3002).
 */
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const app = express();
const PORT = 3003;
const DB_PATH = path.join(__dirname, 'prestamos.db');

const USUARIOS_SERVICE_URL = 'http://localhost:3001';
const LIBROS_SERVICE_URL = 'http://localhost:3002';

app.use(cors());
app.use(express.json());

let db;

/**
 * Guarda el estado actual de `prestamos.db` en disco
 */
function guardarBaseDatos() {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(DB_PATH, buffer);
}

/**
 * Inicializa SQLite y crea la tabla independiente `prestamos`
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
    CREATE TABLE IF NOT EXISTS prestamos (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      usuario_id INTEGER NOT NULL,
      usuario_nombre TEXT NOT NULL,
      libro_id INTEGER NOT NULL,
      libro_titulo TEXT NOT NULL,
      fecha_prestamo TEXT NOT NULL,
      estado TEXT NOT NULL DEFAULT 'ACTIVO'
    );
  `);

  guardarBaseDatos();
}

/**
 * Convierte filas de sql.js en arreglos de objetos
 */
function mapearFilas(resultado) {
  if (!resultado || resultado.length === 0) return [];
  const columnas = resultado[0].columns;
  return resultado[0].values.map((fila) => {
    const obj = {};
    columnas.forEach((col, idx) => {
      obj[col] = fila[idx];
    });
    return obj;
  });
}

/**
 * POST /prestamos
 * 1. Valida que el usuario exista en el microservicio de Usuarios.
 * 2. Valida que el libro exista y esté disponible en el microservicio de Libros.
 * 3. Registra el préstamo y marca el libro como no disponible (disponible = 0).
 */
app.post('/prestamos', async (req, res) => {
  try {
    const usuarioId = Number(req.body.usuario_id);
    const libroId = Number(req.body.libro_id);

    if (!Number.isInteger(usuarioId) || usuarioId <= 0 || !Number.isInteger(libroId) || libroId <= 0) {
      return res.status(400).json({
        error: 'Debe enviar "usuario_id" y "libro_id" como números enteros válidos.'
      });
    }

    // 1. Comunicación con Microservicio de Usuarios
    let respUsuario;
    try {
      respUsuario = await fetch(`${USUARIOS_SERVICE_URL}/usuarios/${usuarioId}`);
    } catch {
      return res.status(503).json({
        error: 'No se pudo conectar con el microservicio de Usuarios (puerto 3001).'
      });
    }

    if (respUsuario.status === 404) {
      return res.status(404).json({
        error: `El usuario con ID ${usuarioId} no existe.`
      });
    }

    if (!respUsuario.ok) {
      return res.status(502).json({
        error: 'Error al validar el usuario en el microservicio de Usuarios.'
      });
    }

    const usuario = await respUsuario.json();

    // 2. Comunicación con Microservicio de Libros
    let respLibro;
    try {
      respLibro = await fetch(`${LIBROS_SERVICE_URL}/libros/${libroId}`);
    } catch {
      return res.status(503).json({
        error: 'No se pudo conectar con el microservicio de Libros (puerto 3002).'
      });
    }

    if (respLibro.status === 404) {
      return res.status(404).json({
        error: `El libro con ID ${libroId} no existe.`
      });
    }

    if (!respLibro.ok) {
      return res.status(502).json({
        error: 'Error al validar el libro en el microservicio de Libros.'
      });
    }

    const libro = await respLibro.json();

    if (libro.disponible !== 1) {
      return res.status(409).json({
        error: `El libro "${libro.titulo}" (ID ${libroId}) no está disponible actualmente.`
      });
    }

    // 3. Registrar préstamo en la BD independiente de Préstamos
    const fechaPrestamo = new Date().toISOString();
    db.run(
      `INSERT INTO prestamos (usuario_id, usuario_nombre, libro_id, libro_titulo, fecha_prestamo, estado)
       VALUES (?, ?, ?, ?, ?, 'ACTIVO');`,
      [usuario.id, usuario.nombre, libro.id, libro.titulo, fechaPrestamo]
    );
    guardarBaseDatos();

    const ultimo = db.exec('SELECT last_insert_rowid() AS id;');
    const nuevoId = ultimo[0].values[0][0];

    // 4. Actualizar disponibilidad del libro a 0 (no disponible) en el microservicio de Libros
    try {
      await fetch(`${LIBROS_SERVICE_URL}/libros/${libro.id}/disponibilidad`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ disponible: 0 })
      });
    } catch (errPatch) {
      console.error('Advertencia al actualizar disponibilidad del libro:', errPatch);
    }

    return res.status(201).json({
      mensaje: 'Préstamo registrado exitosamente.',
      prestamo: {
        id: nuevoId,
        usuario_id: usuario.id,
        usuario_nombre: usuario.nombre,
        libro_id: libro.id,
        libro_titulo: libro.titulo,
        fecha_prestamo: fechaPrestamo,
        estado: 'ACTIVO'
      }
    });
  } catch (err) {
    console.error('Error al registrar préstamo:', err);
    return res.status(500).json({ error: 'Error interno al registrar el préstamo.' });
  }
});

/**
 * GET /prestamos
 * Consulta el historial completo de préstamos registrados
 */
app.get('/prestamos', (req, res) => {
  try {
    const resultado = db.exec(
      'SELECT id, usuario_id, usuario_nombre, libro_id, libro_titulo, fecha_prestamo, estado FROM prestamos ORDER BY id DESC;'
    );
    return res.json(mapearFilas(resultado));
  } catch (err) {
    console.error('Error al consultar historial de préstamos:', err);
    return res.status(500).json({ error: 'Error interno al consultar el historial de préstamos.' });
  }
});

inicializarBD()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Microservicio de Préstamos escuchando en http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('No se pudo inicializar la BD de préstamos:', err);
  });
