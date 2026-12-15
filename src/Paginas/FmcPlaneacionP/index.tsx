'use client';
// src/Paginas/FmcPlaneacionP/index.tsx
//
// (2026-12-15) «Planeación de Entregas FMC» — tablero mensual para equilibrar
// la carga de entregas por día y por CEDI. Solo equipo Integra (PERFILES_PROG
// del backend; guard local por cookies igual que FmcPacientesP).
//
//   - Fila de mini-gráficos por CEDI (recharts) ampliables por modal, con el
//     tope de pacientes/día como línea de referencia.
//   - Calendario mensual: cada día es zona de soltar y cada paciente un chip
//     ARRASTRABLE coloreado por su RUTA (drag & drop HTML5 nativo).
//   - Semilla del mes: el Excel cédula+fecha entra por el importador de
//     programación existente (POST /fmc/pacientes/programacion/importar-excel).
//   - «Generar mes siguiente»: dry-run revisable → aplica creando las entregas
//     del mes siguiente (mismo día; domingo/festivo → siguiente despachable).
//   - Todo movimiento queda en fmc.auditoría (quién/cuándo/diff).

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import Swal from 'sweetalert2';
import {
  FaChevronLeft, FaChevronRight, FaFileExcel, FaHistory, FaMagic, FaSlidersH, FaTable,
} from 'react-icons/fa';
import HeaderModulo from '@/Componentes/HeaderModulo';
import FmcAuditoriaModal from '@/Componentes/FmcAuditoriaModal';
import GraficoCedi from './componentes/GraficoCedi';
import ModalGraficoCedi from './componentes/ModalGraficoCedi';
import TableroCalendario from './componentes/TableroCalendario';
import ModalGenerarMes from './componentes/ModalGenerarMes';
import ModalTopes from './componentes/ModalTopes';
import {
  obtenerTableroPlaneacion, moverProgramacionPlaneacion, importarProgramacionFmc,
  plantillaProgramacionFmcUrl, descargarConAuth,
} from '@/Funciones/ApiPedidos/apiFmc';
import type { DiaTablero, PacienteTablero, TableroPlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import { trackAccion } from '@/Funciones/telemetriaApp';
import { swalImportacionBloqueada } from '@/Funciones/swalImportacion';
import { nombreCedi, ordenarCedis } from './componentes/cedis';
import '../FmcPacientesP/estilos.css';
import './estilos.css';

const PERFILES_INTERNOS = ['ADMIN', 'OPERATIVO', 'CONTROL', 'COORDINADOR', 'ANALISTA'];

const fmtFecha = (iso: string) => {
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y}`;
};

const FmcPlaneacionP: React.FC = () => {
  const router = useRouter();
  const [perfil, setPerfil] = useState('');
  const [listo, setListo] = useState(false);

  const [mes, setMes] = useState(() => format(new Date(), 'yyyy-MM'));
  const [cediFiltro, setCediFiltro] = useState('');   // '' = TODOS
  const [tablero, setTablero] = useState<TableroPlaneacion | null>(null);
  const [cargando, setCargando] = useState(false);

  const [cediExpandido, setCediExpandido] = useState<string | null>(null);
  const [diaResaltado, setDiaResaltado] = useState<string | null>(null);

  const [modalTopes, setModalTopes] = useState(false);
  const [modalGenerar, setModalGenerar] = useState(false);
  const [modalAuditoria, setModalAuditoria] = useState(false);
  const [moviendo, setMoviendo] = useState(false);

  const inputFile = useRef<HTMLInputElement>(null);

  // ── Guard ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    const tieneSesion = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/);
    const perfilCookie = (document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '').toUpperCase();
    if (!tieneSesion) { router.replace('/LoginUsuario'); return; }
    if (!PERFILES_INTERNOS.includes(perfilCookie)) { router.replace('/LoginUsuario'); return; }
    setPerfil(perfilCookie);
    setListo(true);
  }, [router]);

  const cargarTablero = useCallback(async (mesConsulta?: string, cedi?: string) => {
    setCargando(true);
    try {
      const res = await obtenerTableroPlaneacion(mesConsulta ?? mes, cedi ?? cediFiltro);
      setTablero(res);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error cargando el tablero del mes', 'error');
    } finally {
      setCargando(false);
    }
  }, [mes, cediFiltro]);

  useEffect(() => {
    if (listo) cargarTablero();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listo, mes, cediFiltro]);

  // ── Navegación de mes ───────────────────────────────────────────────────────
  const cambiarMes = (delta: number) => {
    const [y, m] = mes.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMes(format(d, 'yyyy-MM'));
    setDiaResaltado(null);
  };

  // ── Drag & drop: soltar un paciente en otro día ─────────────────────────────
  const soltar = async (dia: DiaTablero, paciente: PacienteTablero) => {
    if (moviendo) return;
    if (paciente.estado === 'ENTREGADA') {
      Swal.fire('Entrega ya realizada', 'No se puede mover una entrega ENTREGADA.', 'warning');
      return;
    }
    // Confirmaciones ANTES de llamar al backend (la decisión sigue siendo humana).
    if (dia.domingo || dia.festivo) {
      const r = await Swal.fire({
        title: '¿Mover a un día no despachable?',
        html: `El <b>${fmtFecha(dia.fecha)}</b> es <b>${dia.domingo ? 'domingo' : 'festivo'}</b>.<br/>`
            + 'Los domingos y festivos no se despachan: genere la fecha con «Mes siguiente» o muévala a otro día.',
        icon: 'warning', showCancelButton: true, confirmButtonText: 'Mover igual', cancelButtonText: 'Cancelar',
      });
      if (!r.isConfirmed) return;
    } else {
      const tope = tablero?.topes?.[paciente.cedi] || 0;
      if (tope > 0 && (dia.por_cedi[paciente.cedi] || 0) >= tope) {
        const r = await Swal.fire({
          title: 'Día sobre el tope',
          html: `${nombreCedi(paciente.cedi)} ya tiene <b>${dia.por_cedi[paciente.cedi]}</b> pacientes el `
              + `<b>${fmtFecha(dia.fecha)}</b> (tope <b>${tope}</b>).<br/>¿Moverlo igual?`,
          icon: 'warning', showCancelButton: true, confirmButtonText: 'Mover igual', cancelButtonText: 'Cancelar',
        });
        if (!r.isConfirmed) return;
      }
    }

    setMoviendo(true);
    try {
      const res = await moverProgramacionPlaneacion({ id: paciente.id, fecha_nueva: dia.fecha });
      trackAccion('fmc_planeacion_mover', { cedula: paciente.cedula, cedi: paciente.cedi });
      if (res.advertencia) {
        Swal.fire({ title: 'Movido — con advertencia', html: `${res.mensaje}.<br/><b>${res.advertencia}</b>`, icon: 'warning' });
      }
      await cargarTablero();
    } catch (err: any) {
      Swal.fire('No se pudo mover', err?.response?.data?.detail || 'Error moviendo la entrega', 'error');
    } finally {
      setMoviendo(false);
    }
  };

  // ── Semilla del mes (Excel cédula + fecha del importador existente) ─────────
  const importarSemilla = async (archivo: File) => {
    Swal.fire({ title: 'Importando la semilla…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const res = await importarProgramacionFmc(archivo);
      trackAccion('fmc_planeacion_semilla');
      const creadas = res.procesadas.filter(p => p.accion === 'creada').length;
      const actualizadas = res.procesadas.filter(p => p.accion === 'actualizada').length;
      Swal.fire({
        title: 'Semilla importada',
        html: `<div class="FP-swalResumen">✅ Creadas: <b>${creadas}</b> · ♻️ Actualizadas: <b>${actualizadas}</b></div>`,
        icon: 'success',
      });
      cargarTablero();
    } catch (err: any) {
      if (swalImportacionBloqueada(err)) return;
      Swal.fire('Error', err?.response?.data?.detail || 'Error importando la semilla', 'error');
    }
  };

  if (!listo) return null;

  const nombreMes = tablero?.mes || mes;
  const etiquetaMes = format(parseISO(`${nombreMes}-01`), 'MMMM yyyy', { locale: es });

  return (
    <div className="FP-app FPL-app">
      <HeaderModulo
        titulo="Planeación de Entregas FMC"
        subtitulo="Carga por día y por CEDI · arrastre pacientes para equilibrar"
      />

      <div className="FP-main">
        {/* Barra: mes · CEDI · acciones */}
        <div className="FP-barra FPL-barra">
          <div className="FPL-navegaMes">
            <button className="FP-btn" onClick={() => cambiarMes(-1)} title="Mes anterior"><FaChevronLeft /></button>
            <span className="FPL-mes">{etiquetaMes}</span>
            <button className="FP-btn" onClick={() => cambiarMes(1)} title="Mes siguiente"><FaChevronRight /></button>
          </div>
          <select className="FP-select FPL-selectCedi" value={cediFiltro}
            onChange={e => setCediFiltro(e.target.value)} title="Filtrar por CEDI">
            <option value="">TODOS LOS CEDIS</option>
            {ordenarCedis(tablero?.cedis || []).map(c => <option key={c} value={c}>{nombreCedi(c)}</option>)}
          </select>
          <div className="FP-acciones">
            <button className="FP-btn FP-btn--primario" onClick={() => inputFile.current?.click()}>
              <FaFileExcel /> Importar semilla del mes
            </button>
            <button className="FP-btn" onClick={() => setModalGenerar(true)}>
              <FaMagic /> Generar mes siguiente
            </button>
            <button className="FP-btn" onClick={() => setModalTopes(true)}>
              <FaSlidersH /> Topes por CEDI
            </button>
            <button className="FP-btn" onClick={() => setModalAuditoria(true)}>
              <FaHistory /> Auditoría
            </button>
            <button className="FP-btn" title="Plantilla del Excel de semilla (cédula + fecha)"
              onClick={() => descargarConAuth(plantillaProgramacionFmcUrl, 'plantilla_programacion_fmc.xlsx')
                .catch(() => Swal.fire('Error', 'Error descargando la plantilla', 'error'))}>
              <FaTable /> Plantilla
            </button>
          </div>
        </div>

        <span className="FP-hint">
          {tablero ? `${tablero.total_mes} entregas en ${etiquetaMes}` : '…'}
          {' '}· los SÁBADOS se despachan; domingos y festivos colombianos se corren al siguiente día
          {' '}· la semilla del mes entra por «Importar semilla» (Excel cédula + fecha)
        </span>

        {/* Mini-gráficos por CEDI (ampliables) */}
        {tablero && tablero.cedis.length > 0 && (
          <div className="FPL-graficos">
            {ordenarCedis(tablero.cedis).map(cedi => (
              <GraficoCedi
                key={cedi}
                cedi={cedi}
                dias={tablero.dias}
                tope={tablero.topes[cedi] || 0}
                fechaResaltada={diaResaltado}
                onExpandir={() => setCediExpandido(cedi)}
                onClicDia={(fecha) => setDiaResaltado(diaResaltado === fecha ? null : fecha)}
              />
            ))}
          </div>
        )}

        {/* Calendario con drag & drop */}
        <TableroCalendario
          tablero={tablero}
          cargando={cargando}
          moviendo={moviendo}
          fechaResaltada={diaResaltado}
          onSoltar={soltar}
          onQuitarResalte={() => setDiaResaltado(null)}
        />
      </div>

      {/* Modal gráfico ampliado por CEDI */}
      {cediExpandido && tablero && (
        <ModalGraficoCedi
          cedi={cediExpandido}
          dias={tablero.dias}
          tope={tablero.topes[cediExpandido] || 0}
          fechaResaltada={diaResaltado}
          onClicDia={(fecha) => setDiaResaltado(diaResaltado === fecha ? null : fecha)}
          alCerrar={() => setCediExpandido(null)}
        />
      )}

      {/* Modales */}
      <ModalTopes
        abierto={modalTopes}
        cedis={tablero?.cedis || []}
        alCerrar={(cambio) => { setModalTopes(false); if (cambio) cargarTablero(); }}
      />
      <ModalGenerarMes
        abierto={modalGenerar}
        mesBase={tablero?.mes || mes}
        alCerrar={(cambio) => { setModalGenerar(false); if (cambio) cargarTablero(); }}
      />
      <FmcAuditoriaModal
        abierto={modalAuditoria}
        titulo="📋 Auditoría de la planeación"
        subtitulo="Cada movimiento de pacientes y topes queda aquí con su autor."
        entidad="programacion"
        alCerrar={() => setModalAuditoria(false)}
      />

      {/* Input oculto de la semilla */}
      <input ref={inputFile} type="file" accept=".xlsx" hidden
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importarSemilla(f); }} />
    </div>
  );
};

export default FmcPlaneacionP;
