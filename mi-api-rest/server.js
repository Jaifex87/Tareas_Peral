const express = require('express');
const { Pool } = require('pg');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const cors = require('cors');
const path = require('path');

const app = express();
app.use(cors());
app.use(express.json());
app.use(express.static(path.join(__dirname, 'public')));

const JWT_SECRET = 'clave_secreta_proyecto_isc_2026';

// Configuración de conexión a PostgreSQL
const pool = new Pool({
    user: 'postgres',
    host: 'localhost',
    database: 'Control_Financiero',
    password: '123456',
    port: 5432,
});

// Middleware de Autenticación y RBAC
function verificarToken(req, res, next) {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    if (!token) return res.status(401).json({ error: 'Acceso denegado. Token requerido.' });

    jwt.verify(token, JWT_SECRET, (err, user) => {
        if (err) return res.status(403).json({ error: 'Token inválido o expirado.' });
        req.user = user;
        next();
    });
}

function soloAdmin(req, res, next) {
    if (req.user.rol !== 'ADMIN') {
        return res.status(403).json({ error: 'Acceso prohibido: Se requiere rol ADMIN.' });
    }
    next();
}

// 1. LOGIN
app.post('/api/login', async (req, res) => {
    const { correo, password } = req.body;
    try {
        const result = await pool.query('SELECT * FROM usuarios WHERE correo = $1 AND activo = TRUE', [correo]);
        if (result.rows.length === 0) return res.status(401).json({ error: 'Credenciales incorrectas' });

        const usuario = result.rows[0];
        const validPassword = await bcrypt.compare(password, usuario.password_hash);
        if (!validPassword) return res.status(401).json({ error: 'Credenciales incorrectas' });

        const token = jwt.sign(
            { id_usuario: usuario.id_usuario, rol: usuario.rol, nombre: usuario.nombre_completo },
            JWT_SECRET,
            { expiresIn: '8h' }
        );

        res.json({
            token,
            usuario: {
                id_usuario: usuario.id_usuario,
                nombre: usuario.nombre_completo,
                rol: usuario.rol,
                numero_socio: usuario.numero_socio
            }
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 2. DASHBOARD GLOBAL (Solo ADMIN)
app.get('/api/admin/resumen', verificarToken, soloAdmin, async (req, res) => {
    try {
        const ingresos = await pool.query('SELECT COALESCE(SUM(monto_total_recibido), 0) AS total FROM pagos');
        const egresos = await pool.query('SELECT COALESCE(SUM(monto), 0) AS total FROM egresos');
        const totalIngresos = parseFloat(ingresos.rows[0].total);
        const totalEgresos = parseFloat(egresos.rows[0].total);

        res.json({
            total_recaudado: totalIngresos,
            total_gastado: totalEgresos,
            saldo_neto: totalIngresos - totalEgresos
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 3. GESTIÓN DE MIEMBROS (Solo ADMIN)
app.get('/api/admin/miembros', verificarToken, soloAdmin, async (req, res) => {
    try {
        const result = await pool.query(
            "SELECT id_usuario, numero_socio, nombre_completo, correo, cuota_mensual_base, activo FROM usuarios WHERE rol = 'MIEMBRO' ORDER BY id_usuario"
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.post('/api/admin/miembros', verificarToken, soloAdmin, async (req, res) => {
    const { numero_socio, nombre_completo, correo, password, cuota_mensual_base } = req.body;
    try {
        const hash = await bcrypt.hash(password, 10);
        const result = await pool.query(
            `INSERT INTO usuarios (numero_socio, nombre_completo, correo, password_hash, rol, cuota_mensual_base)
             VALUES ($1, $2, $3, $4, 'MIEMBRO', $5) RETURNING id_usuario, numero_socio, nombre_completo`,
            [numero_socio, nombre_completo, correo, hash, cuota_mensual_base]
        );
        res.status(201).json(result.rows[0]);
    } catch (err) {
        res.status(400).json({ error: 'Error al registrar miembro: ' + err.message });
    }
});

// 4. GENERACIÓN DE CARGOS (Mensuales o Extraordinarios)
app.post('/api/admin/cargos', verificarToken, soloAdmin, async (req, res) => {
    const { tipo_cargo, id_usuario, concepto, periodo_mes, periodo_anio, monto_total, fecha_vencimiento } = req.body;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        if (id_usuario === 'TODOS') {
            const miembros = await client.query("SELECT id_usuario, cuota_mensual_base FROM usuarios WHERE rol = 'MIEMBRO' AND activo = TRUE");
            for (const m of miembros.rows) {
                const monto = tipo_cargo === 'CUOTA_MENSUAL' && !monto_total ? m.cuota_mensual_base : monto_total;
                if (monto > 0) {
                    await client.query(
                        `INSERT INTO cargos (id_usuario, tipo_cargo, concepto, periodo_mes, periodo_anio, monto_total, saldo_pendiente, fecha_vencimiento)
                         VALUES ($1, $2, $3, $4, $5, $6, $6, $7)`,
                        [m.id_usuario, tipo_cargo, concepto, periodo_mes || null, periodo_anio || null, monto, fecha_vencimiento || null]
                    );
                }
            }
        } else {
            await client.query(
                `INSERT INTO cargos (id_usuario, tipo_cargo, concepto, periodo_mes, periodo_anio, monto_total, saldo_pendiente, fecha_vencimiento)
                 VALUES ($1, $2, $3, $4, $5, $6, $6, $7)`,
                [id_usuario, tipo_cargo, concepto, periodo_mes || null, periodo_anio || null, monto_total, fecha_vencimiento || null]
            );
        }
        await client.query('COMMIT');
        res.status(201).json({ mensaje: 'Cargo(s) generado(s) correctamente.' });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

// Listar cargos pendientes o parciales de un miembro (Solo ADMIN)
app.get('/api/admin/cargos/:id_usuario', verificarToken, soloAdmin, async (req, res) => {
    try {
        const result = await pool.query(
            "SELECT * FROM cargos WHERE id_usuario = $1 AND estatus != 'LIQUIDADO' ORDER BY fecha_emision ASC",
            [req.params.id_usuario]
        );
        res.json(result.rows);
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 5. REGISTRO DE PAGOS Y PARCIALIDADES (Transacción ACID)
app.post('/api/admin/pagos', verificarToken, soloAdmin, async (req, res) => {
    const { id_usuario, id_cargo, monto_abonado, metodo_pago, referencia } = req.body;
    const monto = parseFloat(monto_abonado);
    const client = await pool.connect();

    try {
        await client.query('BEGIN');

        // Bloquear fila del cargo para evitar condiciones de carrera
        const cargoRes = await client.query('SELECT * FROM cargos WHERE id_cargo = $1 FOR UPDATE', [id_cargo]);
        if (cargoRes.rows.length === 0) throw new Error('Cargo no encontrado.');

        const cargo = cargoRes.rows[0];
        const saldoActual = parseFloat(cargo.saldo_pendiente);

        if (monto <= 0 || monto > saldoActual) {
            throw new Error(`Monto inválido. El saldo pendiente es $${saldoActual.toFixed(2)}.`);
        }

        // Insertar encabezado de pago
        const pagoRes = await client.query(
            `INSERT INTO pagos (id_usuario, registrado_por, monto_total_recibido, metodo_pago, referencia)
             VALUES ($1, $2, $3, $4, $5) RETURNING id_pago`,
            [id_usuario, req.user.id_usuario, monto, metodo_pago, referencia || null]
        );
        const id_pago = pagoRes.rows[0].id_pago;

        // Insertar detalle de parcialidad
        await client.query(
            `INSERT INTO detalle_pagos (id_pago, id_cargo, monto_abonado) VALUES ($1, $2, $3)`,
            [id_pago, id_cargo, monto]
        );

        // Recalcular saldos y estatus
        const nuevoPagado = parseFloat(cargo.monto_pagado) + monto;
        const nuevoSaldo = parseFloat(cargo.monto_total) - nuevoPagado;
        const nuevoEstatus = nuevoSaldo === 0 ? 'LIQUIDADO' : 'PARCIAL';

        await client.query(
            `UPDATE cargos SET monto_pagado = $1, saldo_pendiente = $2, estatus = $3 WHERE id_cargo = $4`,
            [nuevoPagado, nuevoSaldo, nuevoEstatus, id_cargo]
        );

        await client.query('COMMIT');
        res.status(201).json({ mensaje: 'Abono registrado con éxito.', id_pago, nuevoEstatus, nuevoSaldo });
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

// 6. REGISTRO DE EGRESOS (Transacción ACID)
app.post('/api/admin/egresos', verificarToken, soloAdmin, async (req, res) => {
    const { concepto, categoria, fecha_egreso, monto, comprobante_ref } = req.body;
    const client = await pool.connect();
    try {
        await client.query('BEGIN');
        const result = await client.query(
            `INSERT INTO egresos (registrado_por, concepto, categoria, fecha_egreso, monto, comprobante_ref)
             VALUES ($1, $2, $3, COALESCE($4::timestamp, CURRENT_TIMESTAMP), $5, $6) RETURNING *`,
            [req.user.id_usuario, concepto, categoria, fecha_egreso || null, monto, comprobante_ref || null]
        );
        await client.query('COMMIT');
        res.status(201).json(result.rows[0]);
    } catch (err) {
        await client.query('ROLLBACK');
        res.status(400).json({ error: err.message });
    } finally {
        client.release();
    }
});

// 7. CORTE DE CAJA POR RANGO DE FECHAS
app.get('/api/admin/corte-caja', verificarToken, soloAdmin, async (req, res) => {
    const { fecha_inicio, fecha_fin } = req.query;
    if (!fecha_inicio || !fecha_fin) {
        return res.status(400).json({ error: 'Debe proporcionar fecha_inicio y fecha_fin.' });
    }

    try {
        // a) Saldo inicial previo a fecha_inicio
        const ingPrev = await pool.query(
            'SELECT COALESCE(SUM(monto_total_recibido), 0) AS total FROM pagos WHERE DATE(fecha_pago) < $1',
            [fecha_inicio]
        );
        const egrPrev = await pool.query(
            'SELECT COALESCE(SUM(monto), 0) AS total FROM egresos WHERE DATE(fecha_egreso) < $1',
            [fecha_inicio]
        );
        const saldoInicial = parseFloat(ingPrev.rows[0].total) - parseFloat(egrPrev.rows[0].total);

        // b) Detalle de ingresos del periodo
        const ingresosDetalle = await pool.query(
            `SELECT p.id_pago, p.fecha_pago, u.nombre_completo AS miembro, c.concepto, p.metodo_pago, dp.monto_abonado
             FROM pagos p
             JOIN usuarios u ON p.id_usuario = u.id_usuario
             JOIN detalle_pagos dp ON p.id_pago = dp.id_pago
             JOIN cargos c ON dp.id_cargo = c.id_cargo
             WHERE DATE(p.fecha_pago) BETWEEN $1 AND $2
             ORDER BY p.fecha_pago ASC`,
            [fecha_inicio, fecha_fin]
        );

        // c) Detalle de egresos del periodo
        const egresosDetalle = await pool.query(
            `SELECT id_egreso, fecha_egreso, concepto, categoria, comprobante_ref, monto
             FROM egresos
             WHERE DATE(fecha_egreso) BETWEEN $1 AND $2
             ORDER BY fecha_egreso ASC`,
            [fecha_inicio, fecha_fin]
        );

        const totalIngresosPeriodo = ingresosDetalle.rows.reduce((acc, r) => acc + parseFloat(r.monto_abonado), 0);
        const totalEgresosPeriodo = egresosDetalle.rows.reduce((acc, r) => acc + parseFloat(r.monto), 0);
        const flujoNeto = totalIngresosPeriodo - totalEgresosPeriodo;
        const saldoFinal = saldoInicial + flujoNeto;

        res.json({
            saldo_inicial: saldoInicial,
            total_ingresos_periodo: totalIngresosPeriodo,
            total_egresos_periodo: totalEgresosPeriodo,
            flujo_neto: flujoNeto,
            saldo_final: saldoFinal,
            ingresos: ingresosDetalle.rows,
            egresos: egresosDetalle.rows
        });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

// 8. PORTAL DEL MIEMBRO (Aislamiento estricto por ID del token - Prevención IDOR)
app.get('/api/miembro/estado-cuenta', verificarToken, async (req, res) => {
    // Se usa EXCLUSIVAMENTE req.user.id_usuario proveniente del JWT verificado
    const idUsuario = req.user.id_usuario;
    try {
        const cargos = await pool.query(
            'SELECT * FROM cargos WHERE id_usuario = $1 ORDER BY fecha_emision DESC',
            [idUsuario]
        );
        const pagos = await pool.query(
            `SELECT p.id_pago, p.fecha_pago, c.concepto, dp.monto_abonado, p.metodo_pago, p.referencia
             FROM pagos p
             JOIN detalle_pagos dp ON p.id_pago = dp.id_pago
             JOIN cargos c ON dp.id_cargo = c.id_cargo
             WHERE p.id_usuario = $1
             ORDER BY p.fecha_pago DESC`,
            [idUsuario]
        );

        const adeudoTotal = cargos.rows.reduce((acc, c) => acc + parseFloat(c.saldo_pendiente), 0);
        res.json({ adeudo_total: adeudoTotal, cargos: cargos.rows, pagos: pagos.rows });
    } catch (err) {
        res.status(500).json({ error: err.message });
    }
});

app.listen(3000, () => console.log('Servidor corriendo en http://localhost:3000'));