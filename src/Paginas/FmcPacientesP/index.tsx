'use client';
// src/Paginas/FmcPacientesP/index.tsx
//
// (2026-12-14) Módulo «FMC Pacientes y Entregas» — tabla de pacientes de
// Fresenius Medical Care (cédula llave) + programación de próximas fechas de
// entrega, sobre el schema `fmc` de PostgreSQL.
//
// UNA página, dos modos (patrón DashboardCliente):
//   - modoExterno=false (equipo Integra, ruta /FmcPacientes desde el hub):
//     todo — CRUD, Excel, programación editable y visor de auditoría.
//   - modoExterno=true (cliente FMC, ruta /PortalFmc tras el login): tabla,
//     búsqueda, exportar y CRUD de pacientes (permitido por requisito);
//     programación en SOLO lectura y sin auditoría.
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Swal from 'sweetalert2';
import {
  FaSearch, FaPlus, FaEdit, FaTrash, FaCalendarPlus, FaHistory,
  FaFileExcel, FaDownload, FaUndo, FaChevronLeft, FaChevronRight,
} from 'react-icons/fa';
import HeaderModulo from '@/Componentes/HeaderModulo';
import {
  listarPacientesFmc, obtenerPacienteFmc, crearPacienteFmc, editarPacienteFmc,
  eliminarPacienteFmc, reactivarPacienteFmc, importarPacientesFmc,
  exportarPacientesFmc, agregarProgramacionFmc, editarProgramacionFmc,
  eliminarProgramacionFmc, importarProgramacionFmc, obtenerAuditoriaFmc,
  plantillaPacientesFmcUrl, plantillaProgramacionFmcUrl,
  descargarBlob, descargarConAuth,
} from '@/Funciones/ApiPedidos/apiFmc';
import type { PacienteFmc, PacienteFmcData, ProgramacionFmc, EventoAuditoriaFmc } from '@/Funciones/ApiPedidos/apiFmc';
import { trackAccion } from '@/Funciones/telemetriaApp';
import './estilos.css';

const API_BASE = process.env.NEXT_PUBLIC_API_BASE_URL || 'http://127.0.0.1:8000';

const PERFILES_INTERNOS = ['ADMIN', 'OPERATIVO', 'CONTROL', 'COORDINADOR', 'ANALISTA'];

const CAMPOS: { clave: keyof PacienteFmcData; etiqueta: string; obligatorio?: boolean; ancho?: string }[] = [
  { clave: 'nombre', etiqueta: 'Nombre', obligatorio: true },
  { clave: 'cedula', etiqueta: 'Cédula', obligatorio: true },
  { clave: 'sede', etiqueta: 'Sede' },
  { clave: 'direccion', etiqueta: 'Dirección' },
  { clave: 'divipola', etiqueta: 'Divipola' },
  { clave: 'departamento', etiqueta: 'Departamento' },
  { clave: 'municipio', etiqueta: 'Municipio' },
  { clave: 'poblacion', etiqueta: 'Población' },
  { clave: 'ruta', etiqueta: 'Ruta' },
  { clave: 'cedi', etiqueta: 'CEDI' },
  { clave: 'celular', etiqueta: 'Celular' },
];

const ESTADOS_PROG: Record<string, { etiqueta: string; clase: string }> = {
  PROGRAMADA: { etiqueta: 'Programada', clase: 'FP-chip--prog' },
  REPROGRAMADA: { etiqueta: 'Reprogramada', clase: 'FP-chip--reprog' },
  ENTREGADA: { etiqueta: 'Entregada', clase: 'FP-chip--entregada' },
  CANCELADA: { etiqueta: 'Cancelada', clase: 'FP-chip--cancelada' },
};

const VACIO: PacienteFmcData = {
  cedula: '', nombre: '', sede: '', direccion: '', divipola: '',
  departamento: '', municipio: '', poblacion: '', ruta: '', cedi: '', celular: '',
};

const fmtFecha = (iso?: string | null) => {
  if (!iso) return '—';
  const [y, m, d] = iso.slice(0, 10).split('-');
  return d && m && y ? `${d}/${m}/${y}` : iso;
};

const FmcPacientesP: React.FC<{ modoExterno?: boolean }> = ({ modoExterno = false }) => {
  const router = useRouter();
  const [perfil, setPerfil] = useState('');
  const [listo, setListo] = useState(false);

  const [items, setItems] = useState<PacienteFmc[]>([]);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(0);
  const [cargando, setCargando] = useState(false);
  const LIMITE = 100;

  const [q, setQ] = useState('');
  const [cediFiltro, setCediFiltro] = useState('');
  const [rutaFiltro, setRutaFiltro] = useState('');
  const [verEliminados, setVerEliminados] = useState(false);

  const [modalPaciente, setModalPaciente] = useState<{ abierto: boolean; editando: PacienteFmc | null }>({ abierto: false, editando: null });
  const [form, setForm] = useState<PacienteFmcData>(VACIO);
  const [guardando, setGuardando] = useState(false);

  const [modalProg, setModalProg] = useState<{ abierto: boolean; cedula: string; nombre: string } | null>(null);
  const [proximas, setProximas] = useState<ProgramacionFmc[]>([]);
  const [historial, setHistorial] = useState<ProgramacionFmc[]>([]);
  const [cargandoProg, setCargandoProg] = useState(false);
  const [nuevaFecha, setNuevaFecha] = useState('');
  const [nuevaNota, setNuevaNota] = useState('');

  const [modalAuditoria, setModalAuditoria] = useState(false);
  const [eventos, setEventos] = useState<EventoAuditoriaFmc[]>([]);

  const inputFile = useRef<HTMLInputElement>(null);
  const inputFileProg = useRef<HTMLInputElement>(null);

  const esIntegra = !modoExterno;

  // ── Guard + carga inicial ──────────────────────────────────────────────────
  useEffect(() => {
    const tieneSesion = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/);
    const perfilCookie = (document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '').toUpperCase();
    if (!tieneSesion) { router.replace('/LoginUsuario'); return; }
    const permitido = modoExterno
      ? perfilCookie === 'CLIENTE_FMC'
      : PERFILES_INTERNOS.includes(perfilCookie);
    if (!permitido) { router.replace('/LoginUsuario'); return; }
    setPerfil(perfilCookie);
    setListo(true);
  }, [router, modoExterno]);

  const cargar = useCallback(async (pag = 0) => {
    setCargando(true);
    try {
      const res = await listarPacientesFmc(
        { q, cedi: cediFiltro, ruta: rutaFiltro, activo: verEliminados ? false : true },
        pag * LIMITE, LIMITE,
      );
      setItems(res.items);
      setTotal(res.total);
      setPagina(pag);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error cargando los pacientes', 'error');
    } finally {
      setCargando(false);
    }
  }, [q, cediFiltro, rutaFiltro, verEliminados]);

  useEffect(() => {
    if (listo) cargar(0);
  }, [listo, cargar]);

  // ── Pacientes: CRUD ────────────────────────────────────────────────────────
  const abrirCrear = () => { setForm(VACIO); setModalPaciente({ abierto: true, editando: null }); };

  const abrirEditar = (p: PacienteFmc) => {
    setForm({
      cedula: p.cedula, nombre: p.nombre, sede: p.sede, direccion: p.direccion,
      divipola: p.divipola, departamento: p.departamento, municipio: p.municipio,
      poblacion: p.poblacion, ruta: p.ruta, cedi: p.cedi, celular: p.celular,
    });
    setModalPaciente({ abierto: true, editando: p });
  };

  const guardarPaciente = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.nombre.trim() || !form.cedula.trim()) {
      Swal.fire('Campos requeridos', 'Nombre y cédula son obligatorios.', 'warning');
      return;
    }
    setGuardando(true);
    try {
      if (modalPaciente.editando) {
        await editarPacienteFmc(modalPaciente.editando.cedula, form);
        trackAccion('fmc_editar_paciente');
      } else {
        await crearPacienteFmc(form);
        trackAccion('fmc_crear_paciente');
      }
      setModalPaciente({ abierto: false, editando: null });
      Swal.fire('Listo', modalPaciente.editando ? 'Paciente actualizado' : 'Paciente creado', 'success');
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error guardando el paciente', 'error');
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async (p: PacienteFmc) => {
    const resp = await Swal.fire({
      title: `¿Eliminar a ${p.nombre}?`,
      text: 'Borrado lógico: el paciente desaparece de la tabla pero su programación e historial se conservan.',
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Eliminar', confirmButtonColor: '#d33',
    });
    if (!resp.isConfirmed) return;
    try {
      await eliminarPacienteFmc(p.cedula);
      trackAccion('fmc_eliminar_paciente');
      Swal.fire('Eliminado', 'El paciente quedó eliminado (borrado lógico).', 'success');
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error eliminando', 'error');
    }
  };

  const reactivar = async (p: PacienteFmc) => {
    try {
      await reactivarPacienteFmc(p.cedula);
      Swal.fire('Reactivado', `${p.nombre} volvió a la tabla.`, 'success');
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error reactivando', 'error');
    }
  };

  // ── Excel pacientes ────────────────────────────────────────────────────────
  const importarExcel = async (archivo: File) => {
    Swal.fire({ title: 'Importando…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const res = await importarPacientesFmc(archivo);
      trackAccion('fmc_importar_pacientes');
      const creados = res.procesadas.filter(p => p.accion === 'creado').length;
      const actualizados = res.procesadas.filter(p => p.accion === 'actualizado').length;
      const sinCambios = res.procesadas.filter(p => p.accion === 'sin_cambios').length;
      const erroresHtml = res.errores.length
        ? `<div class="FP-swalErrores">${res.errores.slice(0, 12).map(e => `<div>Fila ${e.fila} (${e.cedula || '—'}): ${e.detalle}</div>`).join('')}${res.errores.length > 12 ? `<div>… y ${res.errores.length - 12} más</div>` : ''}</div>`
        : '';
      Swal.fire({
        title: 'Importación terminada',
        html: `<div class="FP-swalResumen">✅ Creados: <b>${creados}</b> · ♻️ Actualizados: <b>${actualizados}</b> · = Sin cambios: <b>${sinCambios}</b> · ❌ Errores: <b>${res.errores.length}</b></div>${erroresHtml}`,
        icon: res.errores.length ? 'warning' : 'success',
      });
      cargar(0);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error importando el archivo', 'error');
    }
  };

  const exportar = async () => {
    try {
      const blob = await exportarPacientesFmc({ q, cedi: cediFiltro, ruta: rutaFiltro, activo: verEliminados ? false : true });
      descargarBlob(blob, `pacientes_fmc_${new Date().toISOString().slice(0, 10)}.xlsx`);
      trackAccion('fmc_exportar_pacientes');
    } catch {
      Swal.fire('Error', 'Error exportando el Excel', 'error');
    }
  };

  // ── Programación ───────────────────────────────────────────────────────────
  const abrirProgramacion = async (p: PacienteFmc) => {
    setModalProg({ abierto: true, cedula: p.cedula, nombre: p.nombre });
    setCargandoProg(true);
    setNuevaFecha(''); setNuevaNota('');
    try {
      const res = await obtenerPacienteFmc(p.cedula);
      setProximas(res.proximas);
      setHistorial(res.historial);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error cargando la programación', 'error');
      setModalProg(null);
    } finally {
      setCargandoProg(false);
    }
  };

  const agregarFecha = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!nuevaFecha) return;
    try {
      await agregarProgramacionFmc({ cedula: modalProg!.cedula, fecha_entrega: nuevaFecha, nota: nuevaNota });
      trackAccion('fmc_agregar_entrega');
      setNuevaNota('');
      const res = await obtenerPacienteFmc(modalProg!.cedula);
      setProximas(res.proximas); setHistorial(res.historial);
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error agregando la fecha', 'error');
    }
  };

  const cambiarEstadoFecha = async (prog: ProgramacionFmc, estado: string) => {
    try {
      await editarProgramacionFmc(prog.id, { estado });
      const res = await obtenerPacienteFmc(modalProg!.cedula);
      setProximas(res.proximas); setHistorial(res.historial);
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error cambiando el estado', 'error');
    }
  };

  const moverFecha = async (prog: ProgramacionFmc) => {
    const { value: fecha } = await Swal.fire({
      title: 'Mover fecha de entrega',
      input: 'date',
      inputValue: prog.fecha_entrega?.slice(0, 10) || '',
      inputAttributes: { min: new Date().toISOString().slice(0, 10) },
      showCancelButton: true,
      confirmButtonText: 'Mover',
    });
    if (!fecha) return;
    try {
      await editarProgramacionFmc(prog.id, { fecha_entrega: fecha, estado: 'REPROGRAMADA' });
      const res = await obtenerPacienteFmc(modalProg!.cedula);
      setProximas(res.proximas); setHistorial(res.historial);
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error moviendo la fecha', 'error');
    }
  };

  const eliminarFecha = async (prog: ProgramacionFmc) => {
    const resp = await Swal.fire({
      title: `¿Eliminar la entrega del ${fmtFecha(prog.fecha_entrega)}?`,
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Eliminar', confirmButtonColor: '#d33',
    });
    if (!resp.isConfirmed) return;
    try {
      await eliminarProgramacionFmc(prog.id);
      const res = await obtenerPacienteFmc(modalProg!.cedula);
      setProximas(res.proximas); setHistorial(res.historial);
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error eliminando', 'error');
    }
  };

  const importarProgramacion = async (archivo: File) => {
    Swal.fire({ title: 'Importando…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const res = await importarProgramacionFmc(archivo);
      trackAccion('fmc_importar_programacion');
      const creadas = res.procesadas.filter(p => p.accion === 'creada').length;
      const erroresHtml = res.errores.length
        ? `<div class="FP-swalErrores">${res.errores.slice(0, 12).map(e => `<div>Fila ${e.fila} (${e.cedula || '—'}): ${e.detalle}</div>`).join('')}${res.errores.length > 12 ? `<div>… y ${res.errores.length - 12} más</div>` : ''}</div>`
        : '';
      Swal.fire({
        title: 'Programación importada',
        html: `<div class="FP-swalResumen">✅ Creadas: <b>${creadas}</b> · ♻️ Notas actualizadas: <b>${res.procesadas.length - creadas}</b> · ❌ Errores: <b>${res.errores.length}</b></div>${erroresHtml}`,
        icon: res.errores.length ? 'warning' : 'success',
      });
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error importando', 'error');
    }
  };

  // ── Auditoría ──────────────────────────────────────────────────────────────
  const abrirAuditoria = async () => {
    setModalAuditoria(true);
    try {
      const res = await obtenerAuditoriaFmc({ limit: 300 });
      setEventos(res.items);
    } catch {
      Swal.fire('Error', 'Error cargando la auditoría', 'error');
      setModalAuditoria(false);
    }
  };

  const detalleEvento = (ev: EventoAuditoriaFmc): string => {
    if (ev.detalle?.campos?.length) {
      return ev.detalle.campos.map(c => `${c.campo}: ${String(c.valor_anterior ?? '—')} → ${String(c.valor_nuevo ?? '—')}`).join(' · ');
    }
    if (ev.detalle?.resumen) {
      return Object.entries(ev.detalle.resumen).map(([k, v]) => `${k}: ${v}`).join(' · ');
    }
    if (ev.accion === 'eliminacion' && ev.detalle?.snapshot) {
      const s = ev.detalle.snapshot as Record<string, any>;
      return `${s.nombre || ''} ${s.cedula ? `(${s.cedula})` : ''} ${s.fecha_entrega ? '· ' + fmtFecha(s.fecha_entrega) : ''}`.trim() || '—';
    }
    if (ev.accion === 'creacion' && ev.detalle?.snapshot) {
      const s = ev.detalle.snapshot as Record<string, any>;
      return `${s.nombre || ''} ${s.cedula ? `(${s.cedula})` : ''} ${s.fecha_entrega ? '· ' + fmtFecha(s.fecha_entrega) : ''}`.trim() || '—';
    }
    return '—';
  };

  if (!listo) return null;

  const paginas = Math.max(1, Math.ceil(total / LIMITE));

  return (
    <div className="FP-app">
      <HeaderModulo
        titulo="Pacientes FMC y Entregas"
        subtitulo={modoExterno ? 'Portal Fresenius Medical Care' : 'Tabla de pacientes y programación de entregas'}
      />

      <div className="FP-main">
        {/* Barra de filtros y acciones */}
        <div className="FP-barra">
          <div className="FP-filtros">
            <input className="FP-input FP-input--q" placeholder="Buscar por cédula o nombre…"
              value={q} onChange={e => setQ(e.target.value)}
              onKeyDown={e => e.key === 'Enter' && cargar(0)} />
            <input className="FP-input" placeholder="CEDI"
              value={cediFiltro} onChange={e => setCediFiltro(e.target.value)} />
            <input className="FP-input" placeholder="Ruta"
              value={rutaFiltro} onChange={e => setRutaFiltro(e.target.value)} />
            <button className="FP-btn FP-btn--primario" onClick={() => cargar(0)}>
              <FaSearch /> Buscar
            </button>
            <label className="FP-check">
              <input type="checkbox" checked={verEliminados}
                onChange={e => setVerEliminados(e.target.checked)} />
              Ver eliminados
            </label>
          </div>
          <div className="FP-acciones">
            <button className="FP-btn FP-btn--primario" onClick={abrirCrear}><FaPlus /> Nuevo paciente</button>
            {esIntegra && (
              <>
                <button className="FP-btn" onClick={() => inputFile.current?.click()}><FaFileExcel /> Importar pacientes</button>
                <button className="FP-btn" onClick={() => inputFileProg.current?.click()}><FaCalendarPlus /> Importar programación</button>
                <button className="FP-btn" onClick={() => descargarConAuth(`${API_BASE}${plantillaProgramacionFmcUrl}`, 'plantilla_programacion_fmc.xlsx').catch(() => Swal.fire('Error', 'Error descargando la plantilla', 'error'))}><FaDownload /> Plantilla programación</button>
                <button className="FP-btn" onClick={abrirAuditoria}><FaHistory /> Auditoría</button>
              </>
            )}
            <button className="FP-btn" onClick={() => descargarConAuth(`${API_BASE}${plantillaPacientesFmcUrl}`, 'plantilla_pacientes_fmc.xlsx').catch(() => Swal.fire('Error', 'Error descargando la plantilla', 'error'))}><FaDownload /> Plantilla</button>
            <button className="FP-btn" onClick={exportar}><FaFileExcel /> Exportar</button>
          </div>
        </div>
        <span className="FP-hint">
          {total} paciente{total === 1 ? '' : 's'} · {verEliminados ? 'eliminados' : 'activos'}
          {esIntegra ? ' · la programación de entregas la edita solo Integra' : ' · la programación de entregas la define el equipo Integra'}
        </span>

        {/* Tabla */}
        <div className="FP-tablaWrap">
          {cargando ? (
            <div className="FP-cargando">Cargando…</div>
          ) : items.length === 0 ? (
            <div className="FP-vacio">
              <b>Sin pacientes{verEliminados ? ' eliminados' : ''}.</b>
              {esIntegra && <span>Importe el Excel del cliente o cree el primero con «Nuevo paciente».</span>}
            </div>
          ) : (
            <table className="FP-tabla">
              <thead>
                <tr>
                  <th>Nombre</th><th>Cédula</th><th>Sede</th><th>Dirección</th>
                  <th>Municipio</th><th>Población</th><th>Ruta</th><th>CEDI</th>
                  <th>Celular</th><th>Próximas entregas</th><th>Últ. cambio</th><th></th>
                </tr>
              </thead>
              <tbody>
                {items.map(p => (
                  <tr key={p.cedula} className={p.activo === false ? 'FP-fila--eliminada' : ''}>
                    <td className="FP-tdNombre">{p.nombre}</td>
                    <td className="FP-tdCedula">{p.cedula}</td>
                    <td>{p.sede}</td>
                    <td className="FP-tdDireccion" title={p.direccion}>{p.direccion}</td>
                    <td>{p.municipio}{p.departamento ? <span className="FP-suave"> ({p.departamento})</span> : null}</td>
                    <td>{p.poblacion}</td>
                    <td>{p.ruta}</td>
                    <td>{p.cedi}</td>
                    <td>{p.celular}</td>
                    <td className="FP-tdProx">
                      {(p.proximas || []).length === 0
                        ? <span className="FP-suave">—</span>
                        : (p.proximas || []).slice(0, 3).map((f, i) => (
                            <span key={f} className={`FP-chip ${i === 0 ? 'FP-chip--primera' : ''}`}>{fmtFecha(f)}</span>
                          ))}
                    </td>
                    <td className="FP-tdCambio">
                      {p.actualizado_por ? <><span className="FP-suave">{p.actualizado_por}</span><br />{fmtFecha(p.actualizado_en)}</> : '—'}
                    </td>
                    <td className="FP-tdAcciones">
                      <button className="FP-iconBtn" title="Programación de entregas" onClick={() => abrirProgramacion(p)}>
                        <FaCalendarPlus />
                      </button>
                      {p.activo === false ? (
                        <button className="FP-iconBtn FP-iconBtn--ok" title="Reactivar" onClick={() => reactivar(p)}><FaUndo /></button>
                      ) : (
                        <>
                          <button className="FP-iconBtn FP-iconBtn--edit" title="Editar" onClick={() => abrirEditar(p)}><FaEdit /></button>
                          <button className="FP-iconBtn FP-iconBtn--del" title="Eliminar" onClick={() => eliminar(p)}><FaTrash /></button>
                        </>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {/* Paginación */}
        {paginas > 1 && (
          <div className="FP-paginacion">
            <button className="FP-btn" disabled={pagina === 0} onClick={() => cargar(pagina - 1)}><FaChevronLeft /> Anterior</button>
            <span>Página {pagina + 1} de {paginas}</span>
            <button className="FP-btn" disabled={pagina >= paginas - 1} onClick={() => cargar(pagina + 1)}>Siguiente <FaChevronRight /></button>
          </div>
        )}
      </div>

      {/* Inputs de archivo ocultos */}
      <input ref={inputFile} type="file" accept=".xlsx" hidden
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importarExcel(f); }} />
      <input ref={inputFileProg} type="file" accept=".xlsx" hidden
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importarProgramacion(f); }} />

      {/* Modal paciente */}
      {modalPaciente.abierto && (
        <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) setModalPaciente({ abierto: false, editando: null }); }}>
          <form className="FP-modal" onSubmit={guardarPaciente}>
            <h3>{modalPaciente.editando ? 'Editar paciente' : 'Nuevo paciente'}</h3>
            <div className="FP-grid">
              {CAMPOS.map(c => (
                <div key={c.clave} className="FP-campo">
                  <label>{c.etiqueta}{c.obligatorio ? ' *' : ''}</label>
                  <input
                    value={String(form[c.clave] || '')}
                    disabled={c.clave === 'cedula' && !!modalPaciente.editando}
                    title={c.clave === 'cedula' && modalPaciente.editando ? 'La cédula es la llave: no es editable' : undefined}
                    onChange={e => setForm(f => ({ ...f, [c.clave]: e.target.value }))} />
                </div>
              ))}
            </div>
            {modalPaciente.editando && (
              <p className="FP-modalHint">
                Última actualización: <b>{modalPaciente.editando.actualizado_por || modalPaciente.editando.creado_por || '—'}</b>
                {' '}· {fmtFecha(modalPaciente.editando.actualizado_en || modalPaciente.editando.creado_en)}
              </p>
            )}
            <div className="FP-modalPie">
              <button type="button" className="FP-btn" onClick={() => setModalPaciente({ abierto: false, editando: null })}>Cancelar</button>
              <button type="submit" className="FP-btn FP-btn--primario" disabled={guardando}>
                {guardando ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Modal programación */}
      {modalProg?.abierto && (
        <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) setModalProg(null); }}>
          <div className="FP-modal FP-modal--prog">
            <h3>📅 Entregas de {modalProg.nombre}</h3>
            <span className="FP-suave">Cédula {modalProg.cedula}</span>

            {cargandoProg ? (
              <div className="FP-cargando">Cargando programación…</div>
            ) : (
              <>
                <h4>Próximas entregas</h4>
                {proximas.length === 0
                  ? <p className="FP-suave">Sin fechas próximas programadas.</p>
                  : (
                    <table className="FP-tabla FP-tabla--prog">
                      <thead><tr><th>Fecha</th><th>Estado</th><th>Nota</th>{esIntegra && <th></th>}</tr></thead>
                      <tbody>
                        {proximas.map(prog => (
                          <tr key={prog.id}>
                            <td className="FP-tdFecha">{fmtFecha(prog.fecha_entrega)}</td>
                            <td>
                              {esIntegra ? (
                                <select className="FP-select" value={prog.estado} onChange={e => cambiarEstadoFecha(prog, e.target.value)}>
                                  {Object.entries(ESTADOS_PROG).map(([k, v]) => <option key={k} value={k}>{v.etiqueta}</option>)}
                                </select>
                              ) : (
                                <span className={`FP-chip ${ESTADOS_PROG[prog.estado]?.clase || ''}`}>{ESTADOS_PROG[prog.estado]?.etiqueta || prog.estado}</span>
                              )}
                            </td>
                            <td className="FP-tdNota" title={prog.nota}>{prog.nota || '—'}</td>
                            {esIntegra && (
                              <td className="FP-tdAcciones">
                                <button className="FP-iconBtn FP-iconBtn--edit" title="Mover fecha" onClick={() => moverFecha(prog)}><FaEdit /></button>
                                <button className="FP-iconBtn FP-iconBtn--del" title="Eliminar" onClick={() => eliminarFecha(prog)}><FaTrash /></button>
                              </td>
                            )}
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  )}

                {esIntegra && (
                  <form className="FP-formFecha" onSubmit={agregarFecha}>
                    <input type="date" className="FP-input" value={nuevaFecha}
                      min={new Date().toISOString().slice(0, 10)}
                      onChange={e => setNuevaFecha(e.target.value)} required />
                    <input className="FP-input FP-input--nota" placeholder="Nota (opcional)" value={nuevaNota}
                      onChange={e => setNuevaNota(e.target.value)} />
                    <button type="submit" className="FP-btn FP-btn--primario"><FaPlus /> Agregar fecha</button>
                  </form>
                )}

                {historial.length > 0 && (
                  <details className="FP-historial">
                    <summary>Historial ({historial.length})</summary>
                    <table className="FP-tabla FP-tabla--prog">
                      <thead><tr><th>Fecha</th><th>Estado</th><th>Nota</th></tr></thead>
                      <tbody>
                        {historial.map(prog => (
                          <tr key={prog.id} className={prog.estado === 'CANCELADA' ? 'FP-fila--eliminada' : ''}>
                            <td className="FP-tdFecha">{fmtFecha(prog.fecha_entrega)}</td>
                            <td><span className={`FP-chip ${ESTADOS_PROG[prog.estado]?.clase || ''}`}>{ESTADOS_PROG[prog.estado]?.etiqueta || prog.estado}</span></td>
                            <td className="FP-tdNota" title={prog.nota}>{prog.nota || '—'}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </details>
                )}
              </>
            )}

            <div className="FP-modalPie">
              <button className="FP-btn" onClick={() => setModalProg(null)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}

      {/* Modal auditoría (solo Integra) */}
      {modalAuditoria && (
        <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) setModalAuditoria(false); }}>
          <div className="FP-modal FP-modal--aud">
            <h3>📋 Auditoría del módulo</h3>
            <span className="FP-suave">Toda escritura, de Integra y del cliente. Los eventos más recientes primero.</span>
            <div className="FP-tablaWrap FP-tablaWrap--aud">
              <table className="FP-tabla">
                <thead><tr><th>Cuándo</th><th>Quién</th><th>Origen</th><th>Acción</th><th>Entidad</th><th>Detalle</th></tr></thead>
                <tbody>
                  {eventos.map(ev => (
                    <tr key={ev.id}>
                      <td className="FP-tdFecha">{new Date(ev.fecha.replace(' ', 'T') + (ev.fecha.endsWith('Z') ? '' : 'Z')).toLocaleString('es-CO')}</td>
                      <td>{ev.actor_nombre || ev.actor_usuario}</td>
                      <td><span className={`FP-chip ${ev.actor_origen === 'CLIENTE' ? 'FP-chip--reprog' : ''}`}>{ev.actor_origen}</span></td>
                      <td><span className={`FP-chip FP-chip--acc-${ev.accion}`}>{ev.accion}</span></td>
                      <td>{ev.entidad === 'programacion' ? 'entrega' : 'paciente'}{ev.cedula ? ` · ${ev.cedula}` : ''}</td>
                      <td className="FP-tdDetalle" title={detalleEvento(ev)}>{detalleEvento(ev)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            <div className="FP-modalPie">
              <button className="FP-btn" onClick={() => setModalAuditoria(false)}>Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default FmcPacientesP;
