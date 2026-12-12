const API_URL = 'http://localhost:3000/api';
let token = localStorage.getItem('token');
let usuarioActual = JSON.parse(localStorage.getItem('usuario'));
let ultimoCorteData = null;

// Formato moneda MXN
const formatoMoneda = (valor) => new Intl.NumberFormat('es-MX', { style: 'currency', currency: 'MXN' }).format(valor);

// Peticiones autenticadas
async function fetchAuth(endpoint, options = {}) {
    const res = await fetch(`${API_URL}${endpoint}`, {
        ...options,
        headers: {
            'Content-Type': 'application/json',
            'Authorization': `Bearer ${token}`,
            ...options.headers
        }
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Error en la petición');
    return data;
}

// Inicialización de sesión
function inicializarApp() {
    if (!token || !usuarioActual) {
        document.getElementById('login-view').classList.remove('hidden');
        document.getElementById('app-view').classList.add('hidden');
        return;
    }

    document.getElementById('login-view').classList.add('hidden');
    document.getElementById('app-view').classList.remove('hidden');
    document.getElementById('user-name').textContent = usuarioActual.nombre;
    document.getElementById('user-badge').textContent = usuarioActual.rol;

    if (usuarioActual.rol === 'ADMIN') {
        document.getElementById('admin-panel').classList.remove('hidden');
        document.getElementById('miembro-panel').classList.add('hidden');
        cargarDatosAdmin();
    } else {
        document.getElementById('miembro-panel').classList.remove('hidden');
        document.getElementById('admin-panel').classList.add('hidden');
        cargarDatosMiembro();
    }
}

// Login
document.getElementById('login-form').addEventListener('submit', async (e) => {
    e.preventDefault();
    const correo = document.getElementById('correo').value;
    const password = document.getElementById('password').value;
    const errorEl = document.getElementById('login-error');
    errorEl.textContent = '';

    try {
        const res = await fetch(`${API_URL}/login`, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ correo, password })
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data.error);

        token = data.token;
        usuarioActual = data.usuario;
        localStorage.setItem('token', token);
        localStorage.setItem('usuario', JSON.stringify(usuarioActual));
        inicializarApp();
    } catch (err) {
        errorEl.textContent = err.message;
    }
});

// Logout
document.getElementById('btn-logout').addEventListener('click', () => {
    localStorage.clear();
    token = null;
    usuarioActual = null;
    inicializarApp();
});

// Navegación por Pestañas (Admin)
document.querySelectorAll('.tab-btn').forEach(btn => {
    btn.addEventListener('click', () => {
        document.querySelectorAll('.tab-btn').forEach(b => b.classList.remove('active'));
        document.querySelectorAll('.tab-content').forEach(c => c.classList.add('hidden'));
        btn.classList.add('active');
        document.getElementById(btn.dataset.tab).classList.remove('hidden');
    });
});

// --- FUNCIONES ADMINISTRADOR ---
async function cargarDatosAdmin() {
    try {
        const resumen = await fetchAuth('/admin/resumen');
        document.getElementById('kpi-recaudado').textContent = formatoMoneda(resumen.total_recaudado);
        document.getElementById('kpi-gastado').textContent = formatoMoneda(resumen.total_gastado);
        document.getElementById('kpi-saldo').textContent = formatoMoneda(resumen.saldo_neto);

        const miembros = await fetchAuth('/admin/miembros');
        actualizarSelectoresMiembros(miembros);
        renderTablaMiembros(miembros);
    } catch (err) {
        alert(err.message);
    }
}

function actualizarSelectoresMiembros(miembros) {
    const selPago = document.getElementById('pago-miembro');
    const selCargo = document.getElementById('cargo-destino');

    selPago.innerHTML = '<option value="">Seleccione un miembro...</option>';
    selCargo.innerHTML = '<option value="TODOS">Todo el Padrón Activo</option>';

    miembros.forEach(m => {
        const opt = `<option value="${m.id_usuario}">${m.numero_socio} - ${m.nombre_completo}</option>`;
        selPago.innerHTML += opt;
        selCargo.innerHTML += opt;
    });
}

function renderTablaMiembros(miembros) {
    const tbody = document.getElementById('tabla-miembros');
    tbody.innerHTML = miembros.map(m => `
        <tr>
            <td>${m.numero_socio}</td>
            <td>${m.nombre_completo}</td>
            <td>${m.correo}</td>
            <td>${formatoMoneda(m.cuota_mensual_base)}</td>
            <td>${m.activo ? 'Activo' : 'Inactivo'}</td>
        </tr>
    `).join('');
}

// Cargar cargos pendientes al elegir miembro en pagos
document.getElementById('pago-miembro').addEventListener('change', async (e) => {
    const idUsuario = e.target.value;
    const selCargo = document.getElementById('pago-cargo');
    if (!idUsuario) {
        selCargo.innerHTML = '<option value="">Seleccione primero un miembro...</option>';
        return;
    }

    const cargos = await fetchAuth(`/admin/cargos/${idUsuario}`);
    if (cargos.length === 0) {
        selCargo.innerHTML = '<option value="">Sin adeudos pendientes</option>';
        return;
    }

    selCargo.innerHTML = cargos.map(c =>
        `<option value="${c.id_cargo}">${c.concepto} (Saldo: ${formatoMoneda(c.saldo_pendiente)} - ${c.estatus})</option>`
    ).join('');
});

// Registrar Pago / Parcialidad
document.getElementById('form-pago').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        const res = await fetchAuth('/admin/pagos', {
            method: 'POST',
            body: JSON.stringify({
                id_usuario: document.getElementById('pago-miembro').value,
                id_cargo: document.getElementById('pago-cargo').value,
                monto_abonado: document.getElementById('pago-monto').value,
                metodo_pago: document.getElementById('pago-metodo').value,
                referencia: document.getElementById('pago-referencia').value
            })
        });
        alert(`Pago registrado (Folio #${res.id_pago}). Nuevo estatus: ${res.nuevoEstatus}`);
        e.target.reset();
        cargarDatosAdmin();
    } catch (err) {
        alert(err.message);
    }
});

// Emitir Cargo
document.getElementById('form-cargo').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await fetchAuth('/admin/cargos', {
            method: 'POST',
            body: JSON.stringify({
                tipo_cargo: document.getElementById('cargo-tipo').value,
                id_usuario: document.getElementById('cargo-destino').value,
                concepto: document.getElementById('cargo-concepto').value,
                monto_total: document.getElementById('cargo-monto').value,
                periodo_mes: document.getElementById('cargo-mes').value,
                periodo_anio: document.getElementById('cargo-anio').value
            })
        });
        alert('Cargo emitido exitosamente.');
        e.target.reset();
    } catch (err) {
        alert(err.message);
    }
});

// Registrar Egreso
document.getElementById('form-egreso').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await fetchAuth('/admin/egresos', {
            method: 'POST',
            body: JSON.stringify({
                concepto: document.getElementById('egreso-concepto').value,
                categoria: document.getElementById('egreso-categoria').value,
                fecha_egreso: document.getElementById('egreso-fecha').value,
                monto: document.getElementById('egreso-monto').value,
                comprobante_ref: document.getElementById('egreso-comprobante').value
            })
        });
        alert('Egreso registrado y descontado del fondo.');
        e.target.reset();
        cargarDatosAdmin();
    } catch (err) {
        alert(err.message);
    }
});

// Alta de Miembro
document.getElementById('form-miembro').addEventListener('submit', async (e) => {
    e.preventDefault();
    try {
        await fetchAuth('/admin/miembros', {
            method: 'POST',
            body: JSON.stringify({
                numero_socio: document.getElementById('miembro-numero').value,
                nombre_completo: document.getElementById('miembro-nombre').value,
                correo: document.getElementById('miembro-correo').value,
                password: document.getElementById('miembro-pass').value,
                cuota_mensual_base: document.getElementById('miembro-cuota').value
            })
        });
        alert('Miembro dado de alta.');
        e.target.reset();
        cargarDatosAdmin();
    } catch (err) {
        alert(err.message);
    }
});

// Corte de Caja
document.getElementById('form-corte').addEventListener('submit', async (e) => {
    e.preventDefault();
    const inicio = document.getElementById('corte-inicio').value;
    const fin = document.getElementById('corte-fin').value;

    try {
        const data = await fetchAuth(`/admin/corte-caja?fecha_inicio=${inicio}&fecha_fin=${fin}`);
        ultimoCorteData = { inicio, fin, ...data };

        document.getElementById('corte-inicial').textContent = formatoMoneda(data.saldo_inicial);
        document.getElementById('corte-ingresos').textContent = formatoMoneda(data.total_ingresos_periodo);
        document.getElementById('corte-egresos').textContent = formatoMoneda(data.total_egresos_periodo);
        document.getElementById('corte-flujo').textContent = formatoMoneda(data.flujo_neto);
        document.getElementById('corte-final').textContent = formatoMoneda(data.saldo_final);

        document.getElementById('tabla-corte-ingresos').innerHTML = data.ingresos.map(i => `
            <tr>
                <td>#${i.id_pago}</td>
                <td>${new Date(i.fecha_pago).toLocaleString()}</td>
                <td>${i.miembro}</td>
                <td>${i.concepto}</td>
                <td>${i.metodo_pago}</td>
                <td>${formatoMoneda(i.monto_abonado)}</td>
            </tr>
        `).join('');

        document.getElementById('tabla-corte-egresos').innerHTML = data.egresos.map(eg => `
            <tr>
                <td>#${eg.id_egreso}</td>
                <td>${new Date(eg.fecha_egreso).toLocaleString()}</td>
                <td>${eg.concepto}</td>
                <td>${eg.categoria}</td>
                <td>${eg.comprobante_ref || '-'}</td>
                <td>${formatoMoneda(eg.monto)}</td>
            </tr>
        `).join('');

        document.getElementById('corte-resultados').classList.remove('hidden');
        document.getElementById('btn-export-csv').classList.remove('hidden');
    } catch (err) {
        alert(err.message);
    }
});

// Exportar Corte de Caja a CSV
document.getElementById('btn-export-csv').addEventListener('click', () => {
    if (!ultimoCorteData) return;
    let csv = `CORTE DE CAJA (${ultimoCorteData.inicio} a ${ultimoCorteData.fin})\n`;
    csv += `Saldo Inicial,${ultimoCorteData.saldo_inicial}\n`;
    csv += `Total Ingresos,${ultimoCorteData.total_ingresos_periodo}\n`;
    csv += `Total Egresos,${ultimoCorteData.total_egresos_periodo}\n`;
    csv += `Saldo Final,${ultimoCorteData.saldo_final}\n\n`;
    csv += `TIPO,FOLIO,FECHA,DESCRIPCION,MONTO\n`;

    ultimoCorteData.ingresos.forEach(i => {
        csv += `INGRESO,${i.id_pago},"${i.fecha_pago}","${i.miembro} - ${i.concepto}",${i.monto_abonado}\n`;
    });
    ultimoCorteData.egresos.forEach(e => {
        csv += `EGRESO,${e.id_egreso},"${e.fecha_egreso}","${e.concepto} (${e.categoria})",-${e.monto}\n`;
    });

    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `Corte_Caja_${ultimoCorteData.inicio}_${ultimoCorteData.fin}.csv`;
    link.click();
});

// --- FUNCIONES PORTAL MIEMBRO ---
async function cargarDatosMiembro() {
    try {
        const data = await fetchAuth('/miembro/estado-cuenta');
        document.getElementById('miembro-adeudo').textContent = formatoMoneda(data.adeudo_total);

        document.getElementById('tabla-miembro-cargos').innerHTML = data.cargos.map(c => `
            <tr>
                <td>${c.concepto}</td>
                <td>${c.tipo_cargo}</td>
                <td>${c.fecha_emision.split('T')[0]}</td>
                <td>${formatoMoneda(c.monto_total)}</td>
                <td>${formatoMoneda(c.monto_pagado)}</td>
                <td><strong>${formatoMoneda(c.saldo_pendiente)}</strong></td>
                <td><span class="status-pill status-${c.estatus}">${c.estatus}</span></td>
            </tr>
        `).join('');

        document.getElementById('tabla-miembro-pagos').innerHTML = data.pagos.map(p => `
            <tr>
                <td>#${p.id_pago}</td>
                <td>${new Date(p.fecha_pago).toLocaleString()}</td>
                <td>${p.concepto}</td>
                <td>${p.metodo_pago}</td>
                <td>${p.referencia || '-'}</td>
                <td class="text-success">${formatoMoneda(p.monto_abonado)}</td>
            </tr>
        `).join('');
    } catch (err) {
        alert(err.message);
    }
}

// Iniciar
inicializarApp();