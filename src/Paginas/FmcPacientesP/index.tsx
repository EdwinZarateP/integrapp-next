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
  FaFileExcel, FaDownload, FaUndo, FaChevronLeft, FaChevronRight, FaMapMarkedAlt, FaUserSlash,
} from 'react-icons/fa';
import HeaderModulo from '@/Componentes/HeaderModulo';
import FmcPlanificarDivipola from '@/Componentes/FmcPlanificarDivipola';
import FmcAuditoriaModal, { detalleEventoFmc, fmtFechaHoraFmc } from '@/Componentes/FmcAuditoriaModal';
import {
  listarPacientesFmc, obtenerPacienteFmc, crearPacienteFmc, editarPacienteFmc,
  eliminarPacienteFmc, reactivarPacienteFmc, importarPacientesFmc,
  exportarPacientesFmc, agregarProgramacionFmc, editarProgramacionFmc,
  eliminarProgramacionFmc, obtenerAuditoriaFmc,
  plantillaPacientesFmcUrl, lookupDivipolaFmc,
  descargarBlob, descargarConAuth,
} from '@/Funciones/ApiPedidos/apiFmc';
import type { PacienteFmc, PacienteFmcData, ProgramacionFmc, EventoAuditoriaFmc } from '@/Funciones/ApiPedidos/apiFmc';
import { trackAccion } from '@/Funciones/telemetriaApp';
import { swalImportacionBloqueada } from '@/Funciones/swalImportacion';
import './estilos.css';

const PERFILES_INTERNOS = ['ADMIN', 'OPERATIVO', 'CONTROL', 'COORDINADOR', 'ANALISTA'];

// La zona (municipio/departamento/población/ruta/CEDI) NO vive en el paciente:
// se consulta del catálogo por la llave divipola y se muestra como vista previa.
// Sede y celular son OPCIONALES; el celular admite varios números separados
// por guión/coma (VARCHAR(60) en la BD).
// La CÉDULA es la única garantía (llave); todo lo demás puede llegar vacío.
const CAMPOS: { clave: keyof PacienteFmcData; etiqueta: string; obligatorio?: boolean; placeholder?: string }[] = [
  { clave: 'nombre', etiqueta: 'Nombre', placeholder: 'Opcional' },
  { clave: 'cedula', etiqueta: 'Cédula', obligatorio: true },
  { clave: 'sede', etiqueta: 'Sede', placeholder: 'Opcional' },
  { clave: 'direccion', etiqueta: 'Dirección', placeholder: 'Opcional' },
  { clave: 'divipola', etiqueta: 'Divipola', obligatorio: true },
  { clave: 'celular', etiqueta: 'Celular', placeholder: 'Opcional · ej: 3125443396-312447744' },
];

/** Nombre visible: la cédula cuando el paciente no trae nombre. */
const nombreO = (p: PacienteFmc) => p.nombre?.trim() || `Cédula ${p.cedula}`;

const ESTADOS_PROG: Record<string, { etiqueta: string; clase: string }> = {
  PROGRAMADA: { etiqueta: 'Programada', clase: 'FP-chip--prog' },
  REPROGRAMADA: { etiqueta: 'Reprogramada', clase: 'FP-chip--reprog' },
  ENTREGADA: { etiqueta: 'Entregada', clase: 'FP-chip--entregada' },
  CANCELADA: { etiqueta: 'Cancelada', clase: 'FP-chip--cancelada' },
};

const VACIO: PacienteFmcData = {
  cedula: '', nombre: '', sede: '', direccion: '', divipola: '', celular: '',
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
  /** Filtros APLICADOS: solo cambian al presionar Buscar (los inputs por sí
   *  solos no disparan consultas — decisión del usuario 2026-12-14). */
  const [filtros, setFiltros] = useState({ q: '', cedi: '', ruta: '', inactivos: false });

  const [modalPaciente, setModalPaciente] = useState<{ abierto: boolean; editando: PacienteFmc | null }>({ abierto: false, editando: null });
  const [form, setForm] = useState<PacienteFmcData>(VACIO);
  const [guardando, setGuardando] = useState(false);
  /** Vista previa de la zona del catálogo para la divipola digitada. */
  const [zonaPreview, setZonaPreview] = useState<{ ok: boolean; texto: string } | null>(null);

  const [modalProg, setModalProg] = useState<{ abierto: boolean; cedula: string; nombre: string } | null>(null);
  const [proximas, setProximas] = useState<ProgramacionFmc[]>([]);
  const [historial, setHistorial] = useState<ProgramacionFmc[]>([]);
  const [eventosPaciente, setEventosPaciente] = useState<EventoAuditoriaFmc[]>([]);
  const [cargandoProg, setCargandoProg] = useState(false);
  const [nuevaFecha, setNuevaFecha] = useState('');
  const [nuevaNota, setNuevaNota] = useState('');

  const [modalAuditoria, setModalAuditoria] = useState(false);
  const [modalPlanZona, setModalPlanZona] = useState(false);

  const inputFile = useRef<HTMLInputElement>(null);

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
        { q: filtros.q, cedi: filtros.cedi, ruta: filtros.ruta, activo: filtros.inactivos ? false : true },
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
  }, [filtros]);

  /** Aplica los filtros digitados (única forma de disparar la búsqueda). */
  const buscar = () => setFiltros({ q: q.trim(), cedi: cediFiltro.trim(), ruta: rutaFiltro.trim(), inactivos: verEliminados });

  /** Miga: quita UN filtro aplicado y re-consulta (sincroniza input + filtro). */
  const quitarFiltro = (campo: 'q' | 'cedi' | 'ruta' | 'inactivos') => {
    if (campo === 'q') setQ('');
    if (campo === 'cedi') setCediFiltro('');
    if (campo === 'ruta') setRutaFiltro('');
    if (campo === 'inactivos') setVerEliminados(false);
    setFiltros(f => ({ ...f, [campo]: campo === 'inactivos' ? false : '' }));
  };

  const limpiarFiltros = () => {
    setQ(''); setCediFiltro(''); setRutaFiltro(''); setVerEliminados(false);
    setFiltros({ q: '', cedi: '', ruta: '', inactivos: false });
  };

  const hayFiltros = !!(filtros.q || filtros.cedi || filtros.ruta || filtros.inactivos);

  useEffect(() => {
    if (listo) cargar(0);
  }, [listo, cargar]);

  // ── Pacientes: CRUD ────────────────────────────────────────────────────────
  const abrirCrear = () => { setForm(VACIO); setZonaPreview(null); setModalPaciente({ abierto: true, editando: null }); };

  /** Al salir del campo DIVIPOLA consulta el catálogo y muestra la VISTA
   *  PREVIA de la zona (municipio · dpto · ruta · CEDI) — la zona NO se copia
   *  al paciente: vive solo en fmc.divipolas. Si no existe, avisa que el
   *  equipo Integra debe crearla primero (el guardado lo bloquea el backend). */
  const autollenarDesdeDivipola = async (divipola: string) => {
    const valor = divipola.replace(/\D/g, '');
    if (valor.length < 3) { setZonaPreview(null); return; }
    try {
      const res = await lookupDivipolaFmc(valor);
      if (res.encontrada && res.divipola) {
        const z = res.divipola;
        setZonaPreview({
          ok: true,
          texto: `${z.municipio || 'Sin municipio'}${z.departamento ? ` · ${z.departamento}` : ''}`
            + `${z.ruta ? ` · ruta ${z.ruta}` : ''}${z.cedi ? ` · ${z.cedi}` : ''}`
            + `${z.poblacion ? ` · ${z.poblacion}` : ''}`,
        });
      } else {
        setZonaPreview({
          ok: false,
          texto: `La divipola ${valor} NO existe en el catálogo: el equipo Integra debe crearla `
            + `primero (módulo Divipolas) antes de guardar este paciente.`,
        });
      }
    } catch {
      setZonaPreview(null);
    }
  };

  const abrirEditar = (p: PacienteFmc) => {
    setForm({
      cedula: p.cedula, nombre: p.nombre, sede: p.sede, direccion: p.direccion,
      divipola: p.divipola, celular: p.celular,
    });
    setZonaPreview(p.municipio || p.ruta ? {
      ok: true,
      texto: `${p.municipio || 'Sin municipio'}${p.departamento ? ` · ${p.departamento}` : ''}`
        + `${p.ruta ? ` · ruta ${p.ruta}` : ''}${p.cedi ? ` · ${p.cedi}` : ''}`
        + `${p.poblacion ? ` · ${p.poblacion}` : ''}`,
    } : null);
    setModalPaciente({ abierto: true, editando: p });
  };

  const guardarPaciente = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.cedula.trim()) {
      Swal.fire('Campo requerido', 'La cédula es obligatoria (es la llave del paciente).', 'warning');
      return;
    }
    if (!form.divipola.replace(/\D/g, '')) {
      Swal.fire('Campo requerido', 'La divipola es obligatoria (define la zona y la ruta del paciente).', 'warning');
      return;
    }
    setGuardando(true);
    try {
      if (modalPaciente.editando) {
        await editarPacienteFmc(modalPaciente.editando.cedula, form);
        trackAccion('fmc_editar_paciente');
        setModalPaciente({ abierto: false, editando: null });
        Swal.fire('Listo', 'Paciente actualizado', 'success');
      } else {
        const res = await crearPacienteFmc(form);
        trackAccion('fmc_crear_paciente');
        setModalPaciente({ abierto: false, editando: null });
        // (2026-12-16) Al nacer, el paciente entró a su ruta: avisar el día.
        Swal.fire({
          title: 'Paciente creado',
          html: res.fecha_autoasignada
            ? `Quedó agendado automáticamente para el <b>${fmtFecha(res.fecha_autoasignada)}</b> `
              + '— el día con menos pacientes de su ruta. Ajústelo desde Planeación si hace falta.'
            : 'Su ruta todavía no tiene días agendados: la primera fecha la define el equipo Integra.',
          icon: res.fecha_autoasignada ? 'success' : 'info',
        });
      }
      cargar(pagina);
    } catch (err: any) {
      const detalle = err?.response?.data?.detail;
      Swal.fire('Error', typeof detalle === 'string' ? detalle : (detalle?.mensaje || 'Error guardando el paciente'), 'error');
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async (p: PacienteFmc) => {
    const resp = await Swal.fire({
      title: `¿Inactivar a ${nombreO(p)}?`,
      text: 'El paciente queda INACTIVO: desaparece de la vista normal pero sigue viviendo en la base con su programación e historial completos. Se puede reactivar en cualquier momento.',
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Inactivar', confirmButtonColor: '#d33',
    });
    if (!resp.isConfirmed) return;
    try {
      await eliminarPacienteFmc(p.cedula);
      trackAccion('fmc_inactivar_paciente');
      Swal.fire('Inactivado', `${nombreO(p)} quedó inactivo (se ve con «Ver inactivos»).`, 'success');
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error inactivando', 'error');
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
      Swal.fire({
        title: 'Importación terminada',
        html: `<div class="FP-swalResumen">✅ Creados: <b>${creados}</b> · ♻️ Actualizados: <b>${actualizados}</b> · = Sin cambios: <b>${sinCambios}</b></div>`,
        icon: 'success',
      });
      cargar(0);
    } catch (err: any) {
      if (swalImportacionBloqueada(err)) return;   // todo-o-nada (422 estructurado)
      Swal.fire('Error', err?.response?.data?.detail || 'Error importando el archivo', 'error');
    }
  };

  const exportar = async () => {
    try {
      // Exporta lo MISMO que muestra la tabla: los filtros APLICADOS.
      const blob = await exportarPacientesFmc({ q: filtros.q, cedi: filtros.cedi, ruta: filtros.ruta, activo: filtros.inactivos ? false : true });
      descargarBlob(blob, `pacientes_fmc_${new Date().toISOString().slice(0, 10)}.xlsx`);
      trackAccion('fmc_exportar_pacientes');
    } catch {
      Swal.fire('Error', 'Error exportando el Excel', 'error');
    }
  };

  // ── Programación / Expediente del paciente ─────────────────────────────────
  // Se abre con el botón 📅 de la fila y CLICANDO LA CÉDULA: próximas entregas,
  // historial de entregas y (abajo) el historial de CAMBIOS con quién/cuándo.
  const abrirProgramacion = async (p: PacienteFmc) => {
    setModalProg({ abierto: true, cedula: p.cedula, nombre: p.nombre?.trim() || `cédula ${p.cedula}` });
    setCargandoProg(true);
    setNuevaFecha(''); setNuevaNota('');
    setEventosPaciente([]);
    try {
      const res = await obtenerPacienteFmc(p.cedula);
      setProximas(res.proximas);
      setHistorial(res.historial);
      // Historial de cambios (auditoría por cédula, incluidos los de cargas
      // masivas). Best-effort: si falla, el expediente abre sin esa sección.
      try {
        const aud = await obtenerAuditoriaFmc({ cedula: p.cedula, limit: 200 });
        setEventosPaciente(aud.items);
      } catch { /* sin auditoría */ }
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

  // ── Auditoría ──────────────────────────────────────────────────────────────
  const abrirAuditoria = () => setModalAuditoria(true);   // el modal fetchea solo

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
              value={q} onChange={e => setQ(e.target.value)} />
            <input className="FP-input" placeholder="CEDI"
              value={cediFiltro} onChange={e => setCediFiltro(e.target.value)} />
            <input className="FP-input" placeholder="Ruta"
              value={rutaFiltro} onChange={e => setRutaFiltro(e.target.value)} />
            <button className="FP-btn FP-btn--primario" onClick={buscar}>
              <FaSearch /> Buscar
            </button>
            <label className="FP-check">
              <input type="checkbox" checked={verEliminados}
                onChange={e => setVerEliminados(e.target.checked)} />
              Ver inactivos
            </label>
          </div>
          <div className="FP-acciones">
            <button className="FP-btn FP-btn--primario" onClick={abrirCrear}><FaPlus /> Nuevo paciente</button>
            {esIntegra && (
              <>
                <button className="FP-btn" onClick={() => setModalPlanZona(true)}><FaMapMarkedAlt /> Planificar por divipola</button>
                <button className="FP-btn" onClick={() => inputFile.current?.click()}><FaFileExcel /> Importar pacientes</button>
                <button className="FP-btn" onClick={abrirAuditoria}><FaHistory /> Auditoría</button>
              </>
            )}
            <button className="FP-btn" onClick={() => descargarConAuth(plantillaPacientesFmcUrl, 'plantilla_pacientes_fmc.xlsx').catch(() => Swal.fire('Error', 'Error descargando la plantilla', 'error'))}><FaDownload /> Plantilla</button>
            <button className="FP-btn" onClick={exportar}><FaFileExcel /> Exportar</button>
          </div>
        </div>
        {/* Migas de filtros aplicados: clic en ✕ quita y re-consulta */}
        {hayFiltros && (
          <div className="FP-migas">
            {filtros.q && (
              <span className="FP-miga">🔍 «{filtros.q}»<button className="FP-migaX" onClick={() => quitarFiltro('q')}>✕</button></span>
            )}
            {filtros.cedi && (
              <span className="FP-miga">🏢 CEDI: {filtros.cedi}<button className="FP-migaX" onClick={() => quitarFiltro('cedi')}>✕</button></span>
            )}
            {filtros.ruta && (
              <span className="FP-miga">🛣 Ruta: {filtros.ruta}<button className="FP-migaX" onClick={() => quitarFiltro('ruta')}>✕</button></span>
            )}
            {filtros.inactivos && (
              <span className="FP-miga">👤 Inactivos<button className="FP-migaX" onClick={() => quitarFiltro('inactivos')}>✕</button></span>
            )}
            <button className="FP-miga FP-miga--limpiar" onClick={limpiarFiltros}>Limpiar todo</button>
          </div>
        )}
        <span className="FP-hint">
          {total} paciente{total === 1 ? '' : 's'} · {filtros.inactivos ? 'inactivos' : 'vigentes'}
          {esIntegra ? ' · la programación de entregas la edita solo Integra' : ' · la programación de entregas la define el equipo Integra'}
        </span>

        {/* Tabla */}
        <div className="FP-tablaWrap">
          {cargando ? (
            <div className="FP-cargando">Cargando…</div>
          ) : items.length === 0 ? (
            <div className="FP-vacio">
              <b>Sin pacientes {verEliminados ? 'inactivos' : 'vigentes'}.</b>
              {esIntegra && <span>Importe el Excel del cliente o cree el primero con «Nuevo paciente».</span>}
            </div>
          ) : (
            <table className="FP-tabla">
              <thead>
                <tr>
                  <th></th>
                  <th>Nombre</th><th>Cédula</th><th>Sede</th><th>Dirección</th>
                  <th>Municipio</th><th>Población</th><th>Ruta</th><th>CEDI</th>
                  <th>Celular</th><th>Próximas entregas</th><th>Últ. cambio</th>
                </tr>
              </thead>
              <tbody>
                {items.map(p => (
                  <tr key={p.cedula} className={p.activo === false ? 'FP-fila--eliminada' : ''}>
                    <td className="FP-tdAcciones">
                      <button className="FP-iconBtn" title="Programación de entregas" onClick={() => abrirProgramacion(p)}>
                        <FaCalendarPlus />
                      </button>
                      {p.activo === false ? (
                        <button className="FP-iconBtn FP-iconBtn--ok" title="Reactivar (volver a vigente)" onClick={() => reactivar(p)}><FaUndo /></button>
                      ) : (
                        <>
                          <button className="FP-iconBtn FP-iconBtn--edit" title="Editar" onClick={() => abrirEditar(p)}><FaEdit /></button>
                          <button className="FP-iconBtn FP-iconBtn--del" title="Inactivar (sigue en la base, no se borra)" onClick={() => eliminar(p)}><FaUserSlash /></button>
                        </>
                      )}
                    </td>
                    <td className="FP-tdNombre">
                      {p.nombre?.trim() || <span className="FP-suave">—</span>}
                      {p.activo === false && <span className="FP-chip FP-chip--cancelada" style={{ marginLeft: 6 }}>INACTIVO</span>}
                    </td>
                    <td className="FP-tdCedula">
                      <button className="FP-linkCedula" title="Expediente del paciente: entregas e historial de cambios"
                        onClick={() => abrirProgramacion(p)}>
                        {p.cedula}
                      </button>
                    </td>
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

      {/* Modal planificación por divipola (solo Integra) */}
      {esIntegra && (
        <FmcPlanificarDivipola
          abierta={modalPlanZona}
          alCerrar={(refrescar) => { setModalPlanZona(false); if (refrescar) cargar(pagina); }} />
      )}

      {/* Inputs de archivo ocultos */}
      <input ref={inputFile} type="file" accept=".xlsx" hidden
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importarExcel(f); }} />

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
                    value={String(form[c.clave] ?? '')}
                    placeholder={c.placeholder}
                    disabled={c.clave === 'cedula' && !!modalPaciente.editando}
                    title={c.clave === 'cedula' && modalPaciente.editando ? 'La cédula es la llave: no es editable' : undefined}
                    onBlur={c.clave === 'divipola' ? e => autollenarDesdeDivipola(e.target.value) : undefined}
                    onChange={e => setForm(f => ({ ...f, [c.clave]: e.target.value }))} />
                </div>
              ))}
            </div>
            {zonaPreview && (
              <p className={`FP-zonaPreview ${zonaPreview.ok ? '' : 'FP-zonaPreview--error'}`}>
                {zonaPreview.ok ? '🗺️ ' : '⚠️ '}{zonaPreview.texto}
              </p>
            )}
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
            <h3>🧾 Expediente de {modalProg.nombre}</h3>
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
                      <thead><tr>{esIntegra && <th></th>}<th>Fecha</th><th>Estado</th><th>Nota</th></tr></thead>
                      <tbody>
                        {proximas.map(prog => (
                          <tr key={prog.id}>
                            {esIntegra && (
                              <td className="FP-tdAcciones">
                                <button className="FP-iconBtn FP-iconBtn--edit" title="Mover fecha" onClick={() => moverFecha(prog)}><FaEdit /></button>
                                <button className="FP-iconBtn FP-iconBtn--del" title="Eliminar" onClick={() => eliminarFecha(prog)}><FaTrash /></button>
                              </td>
                            )}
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
                    <summary>Entregas pasadas ({historial.length})</summary>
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

                {/* Historial de CAMBIOS del paciente: quién tocó qué y cuándo
                    (ediciones, cargas masivas y también cambios de sus fechas
                    de entrega). Visible para Integra y para el cliente. */}
                {eventosPaciente.length > 0 && (
                  <details className="FP-historial">
                    <summary>Historial de cambios ({eventosPaciente.length})</summary>
                    <div className="FP-tablaWrap FP-tablaWrap--cambios">
                      <table className="FP-tabla FP-tabla--prog">
                        <thead><tr><th>Cuándo</th><th>Quién</th><th>Acción</th><th>Detalle</th></tr></thead>
                        <tbody>
                          {eventosPaciente.map(ev => (
                            <tr key={ev.id}>
                              <td className="FP-tdFecha">{fmtFechaHoraFmc(ev.fecha)}</td>
                              <td>
                                {ev.actor_nombre || ev.actor_usuario}
                                <span className={`FP-chip ${ev.actor_origen === 'CLIENTE' ? 'FP-chip--reprog' : 'FP-chip--prog'}`}>{ev.actor_origen}</span>
                              </td>
                              <td>
                                <span className={`FP-chip FP-chip--acc-${ev.accion}`}>{ev.accion}</span>
                                {ev.entidad === 'programacion' ? ' entrega' : ''}
                              </td>
                              <td className="FP-tdNota" title={detalleEventoFmc(ev)}>{detalleEventoFmc(ev)}</td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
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

      {/* Modal auditoría (solo Integra) — componente compartido con Divipolas */}
      {esIntegra && (
        <FmcAuditoriaModal
          abierto={modalAuditoria}
          titulo="📋 Auditoría del módulo"
          subtitulo="Toda escritura, de Integra y del cliente. Los eventos más recientes primero."
          alCerrar={() => setModalAuditoria(false)} />
      )}
    </div>
  );
};

export default FmcPacientesP;
