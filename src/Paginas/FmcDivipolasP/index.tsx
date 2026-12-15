'use client';
// src/Paginas/FmcDivipolasP/index.tsx
//
// (2026-12-14) Catálogo de Divipolas → Ruta del módulo FMC (tabla `fmc.divipolas`).
// La RUTA de un paciente depende de su divipola: este catálogo alimenta el
// AUTO-LLENADO del formulario de pacientes. Administración SOLO equipo Integra
// (el CLIENTE_FMC solo se beneficia del autollenado, no administra el catálogo).
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import Swal from 'sweetalert2';
import { FaSearch, FaPlus, FaEdit, FaTrash, FaFileExcel, FaDownload, FaChevronLeft, FaChevronRight, FaCalendarPlus, FaHistory } from 'react-icons/fa';
import HeaderModulo from '@/Componentes/HeaderModulo';
import FmcPlanificarDivipola from '@/Componentes/FmcPlanificarDivipola';
import FmcAuditoriaModal from '@/Componentes/FmcAuditoriaModal';
import {
  listarDivipolasFmc, crearDivipolaFmc, editarDivipolaFmc, eliminarDivipolaFmc,
  importarDivipolasFmc, exportarDivipolasFmc, plantillaDivipolasFmcUrl,
  descargarBlob, descargarConAuth,
} from '@/Funciones/ApiPedidos/apiFmc';
import type { DivipolaFmc, DivipolaFmcData } from '@/Funciones/ApiPedidos/apiFmc';
import { trackAccion } from '@/Funciones/telemetriaApp';
import { swalImportacionBloqueada } from '@/Funciones/swalImportacion';
import '../FmcPacientesP/estilos.css';

const PERFILES_INTERNOS = ['ADMIN', 'OPERATIVO', 'CONTROL', 'COORDINADOR', 'ANALISTA'];

const VACIO: DivipolaFmcData = {
  divipola: '', municipio: '', departamento: '', poblacion: '', ruta: '', cedi: '',
  leadtime_urg: null, leadtime_frl: null,
};

const FmcDivipolasP: React.FC = () => {
  const router = useRouter();
  const [listo, setListo] = useState(false);
  const [items, setItems] = useState<DivipolaFmc[]>([]);
  const [total, setTotal] = useState(0);
  const [pagina, setPagina] = useState(0);
  const [cargando, setCargando] = useState(false);
  const LIMITE = 200;

  const [q, setQ] = useState('');
  /** Filtro APLICADO: solo cambia al presionar Buscar (los inputs no disparan). */
  const [filtro, setFiltro] = useState('');
  const [modal, setModal] = useState<{ abierto: boolean; editando: DivipolaFmc | null }>({ abierto: false, editando: null });
  const [form, setForm] = useState<DivipolaFmcData>(VACIO);
  const [guardando, setGuardando] = useState(false);
  const inputFile = useRef<HTMLInputElement>(null);
  const [modalPlan, setModalPlan] = useState<{ abierto: boolean; divipola: string }>({ abierto: false, divipola: '' });
  /** Visor de auditoría: general (sin divipola) o el historial de una zona. */
  const [modalAud, setModalAud] = useState<{ abierto: boolean; divipola?: string }>({ abierto: false });

  useEffect(() => {
    const tieneSesion = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/);
    const perfilCookie = (document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '').toUpperCase();
    if (!tieneSesion || !PERFILES_INTERNOS.includes(perfilCookie)) {
      router.replace('/LoginUsuario');
      return;
    }
    setListo(true);
  }, [router]);

  /** Migas: quitar el filtro aplicado re-consulta (sincroniza input). */
  const quitarFiltro = () => { setQ(''); setFiltro(''); };

  const cargar = useCallback(async (pag = 0) => {
    setCargando(true);
    try {
      const res = await listarDivipolasFmc(filtro, pag * LIMITE, LIMITE);
      setItems(res.items);
      setTotal(res.total);
      setPagina(pag);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error cargando las divipolas', 'error');
    } finally {
      setCargando(false);
    }
  }, [filtro]);

  useEffect(() => {
    if (listo) cargar(0);
  }, [listo, cargar]);

  const abrirCrear = () => { setForm(VACIO); setModal({ abierto: true, editando: null }); };

  const abrirEditar = (d: DivipolaFmc) => {
    setForm({
      divipola: d.divipola, municipio: d.municipio, departamento: d.departamento,
      poblacion: d.poblacion, ruta: d.ruta, cedi: d.cedi,
      leadtime_urg: d.leadtime_urg ?? null, leadtime_frl: d.leadtime_frl ?? null,
    });
    setModal({ abierto: true, editando: d });
  };

  const guardar = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!form.divipola.trim()) {
      Swal.fire('Campo requerido', 'La divipola es obligatoria.', 'warning');
      return;
    }
    setGuardando(true);
    try {
      if (modal.editando) {
        await editarDivipolaFmc(modal.editando.divipola, form);
        trackAccion('fmc_editar_divipola');
      } else {
        await crearDivipolaFmc(form);
        trackAccion('fmc_crear_divipola');
      }
      setModal({ abierto: false, editando: null });
      Swal.fire('Listo', modal.editando ? 'Divipola actualizada' : 'Divipola creada', 'success');
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error guardando la divipola', 'error');
    } finally {
      setGuardando(false);
    }
  };

  const eliminar = async (d: DivipolaFmc) => {
    const resp = await Swal.fire({
      title: `¿Eliminar la divipola ${d.divipola}?`,
      text: `${d.municipio || 'sin municipio'} · ${d.ruta || 'sin ruta'} — los pacientes que la usen NO se modifican.`,
      icon: 'warning', showCancelButton: true, confirmButtonText: 'Eliminar', confirmButtonColor: '#d33',
    });
    if (!resp.isConfirmed) return;
    try {
      await eliminarDivipolaFmc(d.divipola);
      trackAccion('fmc_eliminar_divipola');
      Swal.fire('Eliminada', 'La divipola salió del catálogo.', 'success');
      cargar(pagina);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error eliminando', 'error');
    }
  };

  const importar = async (archivo: File) => {
    Swal.fire({ title: 'Importando…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const res = await importarDivipolasFmc(archivo);
      trackAccion('fmc_importar_divipolas');
      const creadas = res.procesadas.filter(p => p.accion === 'creada').length;
      const actualizadas = res.procesadas.filter(p => p.accion === 'actualizada').length;
      Swal.fire({
        title: 'Importación terminada',
        html: `<div class="FP-swalResumen">✅ Creadas: <b>${creadas}</b> · ♻️ Actualizadas: <b>${actualizadas}</b></div>`,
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
      // Exporta lo mismo que muestra la tabla (filtro aplicado).
      const blob = await exportarDivipolasFmc(filtro);
      descargarBlob(blob, `divipolas_fmc_${new Date().toISOString().slice(0, 10)}.xlsx`);
      trackAccion('fmc_exportar_divipolas');
    } catch {
      Swal.fire('Error', 'Error exportando el Excel', 'error');
    }
  };

  if (!listo) return null;
  const paginas = Math.max(1, Math.ceil(total / LIMITE));

  return (
    <div className="FP-app">
      <HeaderModulo titulo="Divipolas FMC" subtitulo="Catálogo divipola → ruta, CEDI y leadtimes" />

      <div className="FP-main">
        <div className="FP-barra">
          <div className="FP-filtros">
            <input className="FP-input FP-input--q" placeholder="Buscar por divipola, municipio o ruta…"
              value={q} onChange={e => setQ(e.target.value)} />
            <button className="FP-btn FP-btn--primario" onClick={() => setFiltro(q.trim())}><FaSearch /> Buscar</button>
          </div>
          <div className="FP-acciones">
            <button className="FP-btn FP-btn--primario" onClick={abrirCrear}><FaPlus /> Nueva divipola</button>
            <button className="FP-btn" onClick={() => inputFile.current?.click()}><FaFileExcel /> Importar</button>
            <button className="FP-btn" onClick={() => descargarConAuth(plantillaDivipolasFmcUrl, 'plantilla_divipolas_fmc.xlsx').catch(() => Swal.fire('Error', 'Error descargando la plantilla', 'error'))}><FaDownload /> Plantilla</button>
            <button className="FP-btn" onClick={exportar}><FaFileExcel /> Exportar</button>
            <button className="FP-btn" onClick={() => setModalAud({ abierto: true })}><FaHistory /> Auditoría</button>
          </div>
        </div>
        {filtro && (
          <div className="FP-migas">
            <span className="FP-miga">🔍 «{filtro}»<button className="FP-migaX" onClick={quitarFiltro}>✕</button></span>
            <button className="FP-miga FP-miga--limpiar" onClick={quitarFiltro}>Limpiar todo</button>
          </div>
        )}
        <span className="FP-hint">
          {total} divipola{total === 1 ? '' : 's'} en el catálogo · la ruta de un paciente se deriva de su divipola
        </span>

        <div className="FP-tablaWrap">
          {cargando ? (
            <div className="FP-cargando">Cargando…</div>
          ) : items.length === 0 ? (
            <div className="FP-vacio">
              <b>Catálogo vacío.</b>
              <span>Importe el Excel de divipolas o cree la primera con «Nueva divipola».</span>
            </div>
          ) : (
            <table className="FP-tabla">
              <thead>
                <tr>
                  <th></th>
                  <th>Divipola</th><th>Municipio</th><th>Departamento</th><th>Población</th>
                  <th>Ruta</th><th>CEDI</th><th>Leadtime URG</th><th>Leadtime FRL</th>
                </tr>
              </thead>
              <tbody>
                {items.map(d => (
                  <tr key={d.divipola}>
                    <td className="FP-tdAcciones">
                      <button className="FP-iconBtn FP-iconBtn--edit" title="Planificar entregas de esta zona" onClick={() => setModalPlan({ abierto: true, divipola: d.divipola })}><FaCalendarPlus /></button>
                      <button className="FP-iconBtn FP-iconBtn--edit" title="Editar" onClick={() => abrirEditar(d)}><FaEdit /></button>
                      <button className="FP-iconBtn FP-iconBtn--del" title="Eliminar" onClick={() => eliminar(d)}><FaTrash /></button>
                    </td>
                    <td className="FP-tdCedula">
                      <button className="FP-linkCedula" title="Historial de cambios de esta divipola"
                        onClick={() => setModalAud({ abierto: true, divipola: d.divipola })}>
                        {d.divipola}
                      </button>
                    </td>
                    <td className="FP-tdNombre">{d.municipio || '—'}</td>
                    <td>{d.departamento || '—'}</td>
                    <td>{d.poblacion || '—'}</td>
                    <td>{d.ruta || '—'}</td>
                    <td>{d.cedi || '—'}</td>
                    <td>{d.leadtime_urg ?? '—'}</td>
                    <td>{d.leadtime_frl ?? '—'}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>

        {paginas > 1 && (
          <div className="FP-paginacion">
            <button className="FP-btn" disabled={pagina === 0} onClick={() => cargar(pagina - 1)}><FaChevronLeft /> Anterior</button>
            <span>Página {pagina + 1} de {paginas}</span>
            <button className="FP-btn" disabled={pagina >= paginas - 1} onClick={() => cargar(pagina + 1)}>Siguiente <FaChevronRight /></button>
          </div>
        )}
      </div>

      <input ref={inputFile} type="file" accept=".xlsx" hidden
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importar(f); }} />

      <FmcPlanificarDivipola
        abierta={modalPlan.abierto}
        divipolaInicial={modalPlan.divipola}
        alCerrar={() => setModalPlan({ abierto: false, divipola: '' })} />

      <FmcAuditoriaModal
        abierto={modalAud.abierto}
        entidad="divipola"
        cedula={modalAud.divipola}
        titulo={modalAud.divipola ? `📋 Historial de la divipola ${modalAud.divipola}` : '📋 Auditoría del catálogo de divipolas'}
        subtitulo={modalAud.divipola
          ? 'Quién creó, editó o eliminó esta zona, y cuándo (incluidas las cargas masivas).'
          : 'Toda escritura del catálogo, la más reciente primero (incluye creaciones por Excel).'}
        alCerrar={() => setModalAud({ abierto: false })} />

      {modal.abierto && (
        <div className="FP-overlay" onClick={e => { if (e.target === e.currentTarget) setModal({ abierto: false, editando: null }); }}>
          <form className="FP-modal" onSubmit={guardar}>
            <h3>{modal.editando ? 'Editar divipola' : 'Nueva divipola'}</h3>
            <div className="FP-grid">
              {([
                { clave: 'divipola', etiqueta: 'Divipola *', tipo: 'text' },
                { clave: 'municipio', etiqueta: 'Municipio', tipo: 'text' },
                { clave: 'departamento', etiqueta: 'Departamento', tipo: 'text' },
                { clave: 'poblacion', etiqueta: 'Población', tipo: 'text' },
                { clave: 'ruta', etiqueta: 'Ruta', tipo: 'text' },
                { clave: 'cedi', etiqueta: 'CEDI', tipo: 'text' },
                { clave: 'leadtime_urg', etiqueta: 'Leadtime URG (días)', tipo: 'number' },
                { clave: 'leadtime_frl', etiqueta: 'Leadtime FRL (días)', tipo: 'number' },
              ] as const).map(c => (
                <div key={c.clave} className="FP-campo">
                  <label>{c.etiqueta}</label>
                  <input
                    type={c.tipo}
                    value={String(form[c.clave] ?? '')}
                    disabled={c.clave === 'divipola' && !!modal.editando}
                    title={c.clave === 'divipola' && modal.editando ? 'La divipola es la llave: no es editable' : undefined}
                    onChange={e => setForm(f => ({
                      ...f,
                      [c.clave]: c.tipo === 'number'
                        ? (e.target.value === '' ? null : Number(e.target.value))
                        : e.target.value,
                    }))} />
                </div>
              ))}
            </div>
            <div className="FP-modalPie">
              <button type="button" className="FP-btn" onClick={() => setModal({ abierto: false, editando: null })}>Cancelar</button>
              <button type="submit" className="FP-btn FP-btn--primario" disabled={guardando}>
                {guardando ? 'Guardando…' : 'Guardar'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
};

export default FmcDivipolasP;
