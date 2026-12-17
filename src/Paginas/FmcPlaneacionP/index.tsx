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
//     del mes siguiente (mismo día del ANCLA, preservado entre meses; domingo/
//     festivo → siguiente despachable SIN salir del mes: si cruzaría, último
//     día hábil del mes).
//   - Todo movimiento queda en fmc.auditoría (quién/cuándo/diff).

import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { format, parseISO } from 'date-fns';
import { es } from 'date-fns/locale';
import Swal from 'sweetalert2';
import Lottie from 'lottie-react';
import animationPuntos from '@/Imagenes/AnimationPuntos.json';
import {
  FaChevronLeft, FaChevronRight, FaFileDownload, FaFileExcel, FaHistory,
  FaMagic, FaSlidersH, FaTable,
} from 'react-icons/fa';
import HeaderModulo from '@/Componentes/HeaderModulo';
import FmcAuditoriaModal from '@/Componentes/FmcAuditoriaModal';
import GraficoCedi from './componentes/GraficoCedi';
import ModalGraficoCedi from './componentes/ModalGraficoCedi';
import TableroCalendario, { type ArrastreOrigen } from './componentes/TableroCalendario';
import ModalDiaAmpliado from './componentes/ModalDiaAmpliado';
import SkeletonPlaneacion from './componentes/SkeletonPlaneacion';
import SelectorRutas from './componentes/SelectorRutas';
import MenuAcciones from './componentes/MenuAcciones';
import ModalGenerarMes from './componentes/ModalGenerarMes';
import ModalTopes from './componentes/ModalTopes';
import {
  obtenerTableroPlaneacion, moverVariosPlaneacion,
  importarSemillaPlaneacion, ultimaSemillaPlaneacion,
  plantillaProgramacionFmcUrl, descargarConAuth,
} from '@/Funciones/ApiPedidos/apiFmc';
import type { DiaTablero, TableroPlaneacion } from '@/Funciones/ApiPedidos/apiFmc';
import { trackAccion } from '@/Funciones/telemetriaApp';
import { swalImportacionBloqueada } from '@/Funciones/swalImportacion';
import { nombreCedi, ordenarCedis } from './componentes/cedis';
import { MAX_DIAS_MOVIMIENTO, distanciaDespachable, dentroDeAlcance } from './componentes/rutas';
import '../FmcPacientesP/estilos.css';
import './estilos.css';

// Equipo Integra + CLIENTE_FMC (2026-12-16: el cliente entra como
// VISUALIZADOR — ve tablero/gráficos/topes y exporta, pero no arrastra ni
// genera; el backend valida las escrituras con PERFILES_EDICION).
const PERFILES_AUTORIZADOS = ['ADMIN', 'OPERATIVO', 'CONTROL', 'COORDINADOR', 'ANALISTA', 'CLIENTE_FMC'];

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
  /** Rutas elegidas del alcance CEDI ([] = todas). Se RESETean al cambiar de
   *  CEDI: las rutas del dropdown son las del CEDI filtrado. */
  const [rutasSel, setRutasSel] = useState<string[]>([]);
  const [tablero, setTablero] = useState<TableroPlaneacion | null>(null);
  const [cargando, setCargando] = useState(false);

  const [cediExpandido, setCediExpandido] = useState<string | null>(null);
  const [diaResaltado, setDiaResaltado] = useState<string | null>(null);

  const [modalTopes, setModalTopes] = useState(false);
  const [diaAmpliado, setDiaAmpliado] = useState<string | null>(null);
  const [modalGenerar, setModalGenerar] = useState(false);
  const [modalAuditoria, setModalAuditoria] = useState(false);
  const [moviendo, setMoviendo] = useState(false);

  const inputFile = useRef<HTMLInputElement>(null);

  // ── Guard ───────────────────────────────────────────────────────────────────
  useEffect(() => {
    const tieneSesion = document.cookie.match(/(^| )usuarioPedidosCookie=([^;]+)/);
    const perfilCookie = (document.cookie.match(/(^| )perfilPedidosCookie=([^;]+)/)?.[2] || '').toUpperCase();
    if (!tieneSesion) { router.replace('/LoginUsuario'); return; }
    if (!PERFILES_AUTORIZADOS.includes(perfilCookie)) { router.replace('/LoginUsuario'); return; }
    setPerfil(perfilCookie);
    setListo(true);
  }, [router]);

  const cargarTablero = useCallback(async (mesConsulta?: string, cedi?: string, rutas?: string[]) => {
    setCargando(true);
    try {
      const res = await obtenerTableroPlaneacion(mesConsulta ?? mes, cedi ?? cediFiltro, rutas ?? rutasSel);
      setTablero(res);
    } catch (err: any) {
      Swal.fire('Error', err?.response?.data?.detail || 'Error cargando el tablero del mes', 'error');
    } finally {
      setCargando(false);
    }
  }, [mes, cediFiltro, rutasSel]);

  const rutasKey = rutasSel.join(',');

  useEffect(() => {
    if (listo) cargarTablero();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [listo, mes, cediFiltro, rutasKey]);

  // Al cambiar de CEDI las rutas del alcance cambian: se limpia la selección.
  useEffect(() => { setRutasSel([]); }, [cediFiltro]);

  // ── Navegación de mes ───────────────────────────────────────────────────────
  const cambiarMes = (delta: number) => {
    const [y, m] = mes.split('-').map(Number);
    const d = new Date(y, m - 1 + delta, 1);
    setMes(format(d, 'yyyy-MM'));
    setDiaResaltado(null);
  };

  // ── Drag & drop por RUTA o CIUDAD: cada día muestra sus rutas con el
  // conteo (y el día ampliado añade las ciudades de cada ruta); al soltar un
  // grupo en otro día se pregunta CUÁNTOS pacientes mover (1..los que tiene
  // el grupo). Se mueven por orden alfabético, sin ENTREGADAS/CANCELADAS ni
  // colisiones (2026-12-16).
  const soltar = async (dia: DiaTablero, origen: ArrastreOrigen) => {
    if (moviendo) return;
    if (origen.disponibles < 1) return;
    // (2026-12-17) Regla de alcance: máximo 3 días DESPACHABLES de distancia,
    // sin contar domingos ni festivos (el backend también lo valida en /mover
    // y /mover-varios — esto evita el viaje).
    if (tablero && !dentroDeAlcance(tablero.dias, origen.fecha, dia.fecha)) {
      const dias = distanciaDespachable(tablero.dias, origen.fecha, dia.fecha);
      Swal.fire(
        'Movimiento no permitido',
        `Solo se puede mover hasta <b>${MAX_DIAS_MOVIMIENTO} días</b> de distancia `
        + `(sin contar domingos ni festivos): `
        + `del ${fmtFecha(origen.fecha)} al ${fmtFecha(dia.fecha)} son <b>${dias} días despachables</b>.`,
        'warning',
      );
      return;
    }

    // Avisos (domingo/festivo, tope) dentro del MISMO diálogo de cantidad.
    const topes = tablero?.topes || {};
    const avisosCedi = Object.entries(dia.por_cedi)
      .filter(([cedi, n]) => (topes[cedi] || 0) > 0 && n >= topes[cedi])
      .map(([cedi, n]) => `⚠️ ${nombreCedi(cedi)} ya está con <b>${n}/${topes[cedi]}</b> el ${fmtFecha(dia.fecha)}.`)
      .join('<br/>');
    const avisos = [
      (dia.domingo || dia.festivo)
        ? `⚠️ El <b>${fmtFecha(dia.fecha)}</b> es ${dia.domingo ? 'domingo' : 'festivo'}: no se despacha.` : '',
      avisosCedi,
    ].filter(Boolean).join('<br/>');

    const { value: cant } = await Swal.fire({
      title: `Mover al ${fmtFecha(dia.fecha)}`,
      html: `<b>${origen.etiqueta}</b> desde el <b>${fmtFecha(origen.fecha)}</b>.<br/>`
          + `Tiene <b>${origen.disponibles}</b> paciente${origen.disponibles === 1 ? '' : 's'} ese día.`
          + (origen.disponibles > 1 ? '<br/>Se mueven primero por orden alfabético.' : '')
          + (avisos ? `<br/><br/>${avisos}` : ''),
      input: 'number', inputValue: String(origen.disponibles),   // por defecto TODOS los del grupo
      inputAttributes: { min: '1', max: String(origen.disponibles), step: '1' },
      showCancelButton: true, confirmButtonText: 'Mover', cancelButtonText: 'Cancelar',
      inputValidator: (v: any) => (!v || isNaN(parseInt(v, 10)) || parseInt(v, 10) < 1)
        ? 'Ingrese una cantidad válida' : null,
    });
    if (!cant) return;
    const n = Math.min(origen.disponibles, Math.max(1, parseInt(cant, 10)));

    setMoviendo(true);
    try {
      const res = await moverVariosPlaneacion({
        fecha_origen: origen.fecha,
        fecha_destino: dia.fecha,
        cantidad: n,
        // Grupo elegido: ciudad (si viene) o ruta — los «SIN RUTA»/«SIN
        // CIUDAD» viajan con sus flags para que el backend los filtre.
        ...(origen.municipio || origen.sinMunicipio
          ? { municipio: origen.sinMunicipio ? undefined : origen.municipio, sin_municipio: origen.sinMunicipio }
          : { ruta: origen.ruta === 'SIN RUTA' ? undefined : origen.ruta, sin_ruta: origen.ruta === 'SIN RUTA' }),
      });
      trackAccion('fmc_planeacion_mover_varios', { grupo: origen.etiqueta, cantidad: n });
      Swal.fire({
        title: res.movidas === 0 ? 'Nada movido' : 'Lote movido',
        html: `${res.mensaje}`
            + (res.omitidas_colision ? `<br/>${res.omitidas_colision} quedaron por ya tener entrega ese día.` : '')
            + (res.disponibles < n ? `<br/>Solo había ${res.disponibles} disponibles.` : '')
            + (res.advertencias?.length ? `<br/><b>${res.advertencias.join('<br/>')}</b>` : ''),
        icon: res.advertencias?.length ? 'warning' : (res.movidas === 0 ? 'info' : 'success'),
      });
      await cargarTablero();
    } catch (err: any) {
      Swal.fire('No se pudo mover', err?.response?.data?.detail || 'Error moviendo las entregas', 'error');
    } finally {
      setMoviendo(false);
    }
  };

  // ── Niveles (2026-12-16): OPERATIVO y CONTROL son VISUALIZADORES (ven el
  // tablero y exportan, no generan ni mueven); COORDINADOR = ANALISTA; ADMIN
  // todo. El backend lo valida de verdad (PERFILES_EDICION/SEMILLA).
  const esEditor = perfil === 'ADMIN' || perfil === 'ANALISTA' || perfil === 'COORDINADOR';

  // ── Semilla del mes — SOLO ADMIN/ANALISTA/COORDINADOR ───
  // La semilla NACE los datos del mes: se sube UNA vez al arrancar la
  // planeación; el equilibrio fino se hace arrastrando en el tablero.
  const puedeSemilla = esEditor;

  const pedirSemilla = () => inputFile.current?.click();

  const importarSemilla = async (archivo: File) => {
    // Aviso de re-carga: si ya se subió una, la persona confirma consciente.
    try {
      const ult = await ultimaSemillaPlaneacion();
      if (ult?.encontrada) {
        const r = await Swal.fire({
          title: 'Ya se subió una semilla',
          html: `La última la cargó <b>${ult.actor}</b> el <b>${(ult.fecha || '').slice(0, 16).replace('T', ' ')}</b>.`
              + '<br/>La semilla nace los datos del mes: para ajustar fechas use el tablero (arrastrar).'
              + '<br/>¿Subir otra igual?',
          icon: 'warning', showCancelButton: true,
          confirmButtonText: 'Subir otra vez', cancelButtonText: 'Cancelar',
        });
        if (!r.isConfirmed) return;
      }
    } catch { /* si no se puede consultar, seguimos con la carga */ }

    Swal.fire({ title: 'Importando la semilla…', allowOutsideClick: false, didOpen: () => Swal.showLoading() });
    try {
      const res = await importarSemillaPlaneacion(archivo);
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

  // ── Descargar la planeación del mes (Excel con los filtros aplicados) ──────
  // Se genera EN EL CLIENTE con la librería xlsx (patrón DashboardCliente):
  // UNA hoja de detalle (una fila por entrega con la ficha del paciente).
  const exportarPlaneacion = async () => {
    if (!tablero) return;
    try {
      const XLSX = await import('xlsx');
      const detalle = tablero.dias.flatMap(d => d.pacientes.map(p => ({
        'Fecha despacho': fmtFecha(d.fecha),          // DD/MM/AAAA
        'Cédula': p.cedula,                           // texto plano (SheetJS la escribe como celda de texto)
        'Nombre': p.nombre || '',
        'Sede': p.sede || '',
        'Dirección': p.direccion || '',
        'Celular': p.celular || '',
        'CEDI': nombreCedi(p.cedi),
        'Ruta': p.ruta || '',
        'Ciudad': p.municipio || '',
        'Divipola': p.divipola || '',
        'Estado': p.estado,
        'Nota': p.nota || '',
      })));
      const wb = XLSX.utils.book_new();
      XLSX.utils.book_append_sheet(wb, XLSX.utils.json_to_sheet(detalle), 'Planeación');
      const sufijo = (tablero.cedi_filtro ? `_${tablero.cedi_filtro}` : '')
        + (rutasSel.length ? `_${rutasSel.length}rutas` : '');
      XLSX.writeFile(wb, `planeacion_fmc_${tablero.mes}${sufijo}.xlsx`);
      trackAccion('fmc_planeacion_exportar', { mes: tablero.mes, filas: detalle.length });
    } catch {
      Swal.fire('Error', 'Error generando el Excel de la planeación', 'error');
    }
  };

  if (!listo) return null;

  const nombreMes = tablero?.mes || mes;
  const etiquetaMes = format(parseISO(`${nombreMes}-01`), 'MMMM yyyy', { locale: es });

  return (
    <div className="FP-app FPL-app">
      <HeaderModulo
        titulo="Planeación de Entregas FMC"
        subtitulo="Cada día muestra sus rutas y pacientes · arrastre una RUTA a otro día y diga cuántos mover"
      />

      <div className="FP-main">
        {/* Barra limpia: tarjeta de FILTROS a la izquierda (mes · CEDI · rutas
            · total), acciones a la derecha (solo la principal visible + menú
            desplegable con el resto — 2026-12-16). */}
        <div className="FPL-barraNueva">
          <div className="FPL-filtrosCard">
            <div className="FPL-filtroGrupo FPL-filtroGrupo--mes">
              <label>Mes</label>
              <div className="FPL-navegaMes">
                <button className="FPL-flecha" onClick={() => cambiarMes(-1)} title="Mes anterior"><FaChevronLeft /></button>
                <span className="FPL-mes">{etiquetaMes}</span>
                <button className="FPL-flecha" onClick={() => cambiarMes(1)} title="Mes siguiente"><FaChevronRight /></button>
              </div>
            </div>
            <div className="FPL-filtroGrupo">
              <label>CEDI</label>
              <select className="FP-select" value={cediFiltro}
                onChange={e => setCediFiltro(e.target.value)} title="Filtrar por CEDI">
                <option value="">TODOS</option>
                {ordenarCedis(tablero?.cedis || []).map(c => <option key={c} value={c}>{nombreCedi(c)}</option>)}
              </select>
            </div>
            <div className="FPL-filtroGrupo FPL-filtroGrupo--crece">
              <label>Rutas {rutasSel.length > 0 && <span className="FPL-filtroActivos">{rutasSel.length}</span>}</label>
              <SelectorRutas
                rutas={tablero?.rutas || []}
                seleccionadas={rutasSel}
                alCambiar={setRutasSel}
              />
            </div>
          </div>

          <div className="FPL-accionesDerecha">
            <MenuAcciones acciones={[
              { id: 'exportar', etiqueta: 'Descargar planeación (Excel)',
                descripcion: 'El mes y los filtros aplicados',
                icono: FaFileDownload, onClick: exportarPlaneacion },
              ...(esEditor ? [
                { id: 'generar', etiqueta: 'Generar mes siguiente',
                  descripcion: 'Crea las entregas del mes que viene',
                  icono: FaMagic, onClick: () => setModalGenerar(true) },
              ] : []),
              ...(puedeSemilla ? [{
                id: 'semilla', etiqueta: 'Importar semilla del mes',
                descripcion: 'Una vez al arrancar el mes',
                icono: FaFileExcel, onClick: pedirSemilla,
              }] : []),
              ...(esEditor ? [
                { id: 'topes', etiqueta: 'Topes por CEDI',
                  descripcion: 'Tope de pacientes por día (advertencia)',
                  icono: FaSlidersH, onClick: () => setModalTopes(true) },
              ] : []),
              { id: 'auditoria', etiqueta: 'Auditoría',
                descripcion: 'Quién movió qué y cuándo',
                icono: FaHistory, onClick: () => setModalAuditoria(true) },
              ...(puedeSemilla ? [{
                id: 'plantilla', etiqueta: 'Plantilla Excel',
                descripcion: 'Cédula + fecha (semilla del mes)',
                icono: FaTable,
                onClick: () => descargarConAuth(plantillaProgramacionFmcUrl, 'plantilla_programacion_fmc.xlsx')
                  .catch(() => Swal.fire('Error', 'Error descargando la plantilla', 'error')) },
              ] : []),
            ]} />
          </div>
        </div>

        {/* Migas de filtros aplicados: clic en ✕ quita y re-consulta (patrón
            FP-migas de FmcPacientesP — 2026-12-16). */}
        {(cediFiltro || rutasSel.length > 0) && (
          <div className="FP-migas">
            {cediFiltro && (
              <span className="FP-miga">🏢 CEDI: {nombreCedi(cediFiltro)}
                <button className="FP-migaX" onClick={() => setCediFiltro('')} title="Quitar filtro de CEDI">✕</button>
              </span>
            )}
            {rutasSel.map(r => (
              <span key={r} className="FP-miga">🛣 Ruta: {r}
                <button className="FP-migaX" onClick={() => setRutasSel(rs => rs.filter(x => x !== r))} title="Quitar esta ruta">✕</button>
              </span>
            ))}
            <button className="FP-miga FP-miga--limpiar"
              onClick={() => { setCediFiltro(''); setRutasSel([]); }}>Limpiar todo</button>
          </div>
        )}

        <span className="FP-hint">
          {esEditor
            ? 'Los SÁBADOS se despachan; domingos y festivos se corren al siguiente día · arrastre una RUTA a otro día y diga cuántos pacientes mover · doble clic en un día lo amplía'
            : 'Vista de solo lectura: puede consultar el tablero, filtrar y descargar la planeación · doble clic en un día lo amplía'}
        </span>

        {/* Primera carga: esqueleto con el mismo layout (gráficos + calendario)
            para que no haya salto; en re-consultas se mantiene lo ya pintado. */}
        {cargando && !tablero ? (
          <SkeletonPlaneacion />
        ) : (
          <>
            {/* Mini-gráficos por CEDI (ampliables): con 1 CEDI filtrado ocupa la
                mitad y centrado; con 2, ambos mitad/mitad; de 3 en adelante la
                grilla fluye normal (2026-12-16). */}
            {tablero && tablero.cedis.length > 0 && (
              <div className={`FPL-graficos${tablero.cedis.length === 1 ? ' FPL-graficos--1' : tablero.cedis.length === 2 ? ' FPL-graficos--2' : ''}`}>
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
              moviendo={moviendo}
              soloLectura={!esEditor}
              fechaResaltada={diaResaltado}
              onSoltar={soltar}
              onAbrirDia={setDiaAmpliado}
              onQuitarResalte={() => setDiaResaltado(null)}
            />
          </>
        )}
      </div>

      {/* Modal gráfico ampliado por CEDI */}
      {cediExpandido && tablero && (
        <ModalGraficoCedi
          cedi={cediExpandido}
          tablero={tablero}
          tope={tablero.topes[cediExpandido] || 0}
          moviendo={moviendo}
          soloLectura={!esEditor}
          fechaResaltada={diaResaltado}
          onClicDia={(fecha) => setDiaResaltado(diaResaltado === fecha ? null : fecha)}
          onSoltar={soltar}
          alCerrar={() => setCediExpandido(null)}
        />
      )}

      {/* Día ampliado: rutas y ciudades a la izquierda, calendario a la derecha */}
      {diaAmpliado && tablero && (
        <ModalDiaAmpliado
          tablero={tablero}
          fecha={diaAmpliado}
          moviendo={moviendo}
          soloLectura={!esEditor}
          alCerrar={() => setDiaAmpliado(null)}
          onSoltar={soltar}
        />
      )}

      {/* Modales */}
      <ModalTopes
        abierto={modalTopes}
        mes={tablero?.mes || mes}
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

      {/* Indicador de movimiento en curso (encima de todo, incluso del modal
          del día ampliado — el Swal vive más arriba aún, en 99999). */}
      {moviendo && (
        <div className="FPL-moviendoCapa">
          <Lottie animationData={animationPuntos} loop style={{ width: 140, height: 140 }} />
          <span>Moviendo pacientes…</span>
        </div>
      )}

      {/* Input oculto de la semilla */}
      <input ref={inputFile} type="file" accept=".xlsx" hidden
        onChange={e => { const f = e.target.files?.[0]; e.target.value = ''; if (f) importarSemilla(f); }} />
    </div>
  );
};

export default FmcPlaneacionP;
