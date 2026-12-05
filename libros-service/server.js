/**
 * Microservicio de Libros (Puerto 3002)
 * Responsabilidad única: gestionar el catálogo de libros, su disponibilidad
 * y su consulta/actualización con base de datos independiente (libros.db).
 */
const express = require('express');
const cors = require('cors');
const fs = require('fs');
const path = require('path');
const initSqlJs = require('sql.js');

const app = express();
const PORT = 3002;
const DB_PATH = path.join(__dirname, 'libros.db');

app.use(cors());
app.use(express.json());

let db;

/**
 * Persiste en disco la base de datos independiente `libros.db`
 */
function guardarBaseDatos() {
  const data = db.export();
  const buffer = Buffer.from(data);
  fs.writeFileSync(DB_PATH, buffer);
}

/**
 * Inicializa SQLite y crea la tabla independiente `libros`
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
    CREATE TABLE IF NOT EXISTS libros (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      titulo TEXT NOT NULL,
      autor TEXT NOT NULL,
      disponible INTEGER NOT NULL DEFAULT 1,
      creado_en TEXT NOT NULL
    );
  `);

  guardarBaseDatos();
}

/**
 * Convierte filas de sql.js en arreglos de objetos legibles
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
 * POST /libros
 * Registra un nuevo libro (disponible por defecto = 1)
 */
app.post('/libros', (req, res) => {
  try {
    const { titulo, autor } = req.body;

    if (!titulo || !titulo.trim() || !autor || !autor.trim()) {
      return res.status(400).json({
        error: 'Los campos "titulo" y "autor" son obligatorios.'
      });
    }

    const tituloLimpio = titulo.trim();
    const autorLimpio = autor.trim();
    const creadoEn = new Date().toISOString();

    db.run(
      'INSERT INTO libros (titulo, autor, disponible, creado_en) VALUES (?, ?, 1, ?);',
      [tituloLimpio, autorLimpio, creadoEn]
    );
    guardarBaseDatos();

    const ultimo = db.exec('SELECT last_insert_rowid() AS id;');
    const nuevoId = ultimo[0].values[0][0];

    return res.status(201).json({
      mensaje: 'Libro registrado correctamente.',
      libro: {
        id: nuevoId,
        titulo: tituloLimpio,
        autor: autorLimpio,
        disponible: 1,
        creado_en: creadoEn
      }
    });
  } catch (err) {
    console.error('Error al registrar libro:', err);
    return res.status(500).json({ error: 'Error interno al registrar el libro.' });
  }
});

/**
 * GET /libros/disponibles
 * Consulta únicamente los libros que están disponibles (disponible = 1)
 */
app.get('/libros/disponibles', (req, res) => {
  try {
    const resultado = db.exec(
      'SELECT id, titulo, autor, disponible, creado_en FROM libros WHERE disponible = 1 ORDER BY id DESC;'
    );
    return res.json(mapearFilas(resultado));
  } catch (err) {
    console.error('Error al consultar libros disponibles:', err);
    return res.status(500).json({ error: 'Error interno al consultar libros disponibles.' });
  }
});

/**
 * GET /libros
 * Consulta todos los libros registrados (útil para trazabilidad en el frontend)
 */
app.get('/libros', (req, res) => {
  try {
    const resultado = db.exec(
      'SELECT id, titulo, autor, disponible, creado_en FROM libros ORDER BY id DESC;'
    );
    return res.json(mapearFilas(resultado));
  } catch (err) {
    console.error('Error al consultar libros:', err);
    return res.status(500).json({ error: 'Error interno al consultar los libros.' });
  }
});

/**
 * GET /libros/:id
 * Consulta un libro por su ID (usado por Préstamos para validar existencia y disponibilidad)
 */
app.get('/libros/:id', (req, res) => {
  try {
    const id = Number(req.params.id);

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'El ID del libro debe ser un número válido.' });
    }

    const resultado = db.exec(
      'SELECT id, titulo, autor, disponible, creado_en FROM libros WHERE id = ?;',
      [id]
    );
    const filas = mapearFilas(resultado);

    if (filas.length === 0) {
      return res.status(404).json({ error: 'Libro no encontrado.' });
    }

    return res.json(filas[0]);
  } catch (err) {
    console.error('Error al buscar libro por ID:', err);
    return res.status(500).json({ error: 'Error interno al buscar el libro.' });
  }
});

/**
 * PATCH /libros/:id/disponibilidad
 * Actualiza el estado de disponibilidad (0 = prestado, 1 = disponible)
 */
app.patch('/libros/:id/disponibilidad', (req, res) => {
  try {
    const id = Number(req.params.id);
    const { disponible } = req.body;

    if (!Number.isInteger(id) || id <= 0) {
      return res.status(400).json({ error: 'El ID del libro debe ser un número válido.' });
    }

    if (disponible !== 0 && disponible !== 1) {
      return res.status(400).json({ error: 'El campo "disponible" debe ser 0 o 1.' });
    }

    const existe = mapearFilas(
      db.exec('SELECT id, titulo, autor, disponible, creado_en FROM libros WHERE id = ?;', [id])
    );

    if (existe.length === 0) {
      return res.status(404).json({ error: 'Libro no encontrado.' });
    }

    db.run('UPDATE libros SET disponible = ? WHERE id = ?;', [disponible, id]);
    guardarBaseDatos();

    const actualizado = mapearFilas(
      db.exec('SELECT id, titulo, autor, disponible, creado_en FROM libros WHERE id = ?;', [id])
    )[0];

    return res.json({
      mensaje: 'Disponibilidad actualizada.',
      libro: actualizado
    });
  } catch (err) {
    console.error('Error al actualizar disponibilidad:', err);
    return res.status(500).json({ error: 'Error interno al actualizar disponibilidad.' });
  }
});

inicializarBD()
  .then(() => {
    app.listen(PORT, () => {
      console.log(`Microservicio de Libros escuchando en http://localhost:${PORT}`);
    });
  })
  .catch((err) => {
    console.error('No se pudo inicializar la BD de libros:', err);
  });
