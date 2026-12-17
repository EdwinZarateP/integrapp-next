'use client';
// src/Paginas/FmcPlaneacionP/componentes/SkeletonPlaneacion.tsx
//
// (2026-12-17) Esqueleto de carga de la página (shimmer CSS, sin librerías —
// mismo patrón de IndicadoresOtrosCostosP): ocupa el MISMO espacio que el
// contenido real (fila de mini-gráficos por CEDI + calendario mensual) para
// que no haya salto al llegar los datos.

const Skel = ({ className = '' }: { className?: string }) => (
  <div className={`FPL-skel ${className}`} />
);

const SkeletonPlaneacion: React.FC = () => (
  <div aria-hidden="true">
    {/* Fila de mini-gráficos por CEDI (5 = los CEDIs reales). */}
    <div className="FPL-graficos">
      {[0, 1, 2, 3, 4].map(i => (
        <div key={i} className="FPL-graficoCard">
          <div className="FPL-graficoHead">
            <Skel className="FPL-skelTitulo" />
            <Skel className="FPL-skelChip" />
          </div>
          <Skel className="FPL-skelGrafico" />
        </div>
      ))}
    </div>

    {/* Calendario mensual: cabecera + 5 semanas de celdas. */}
    <div className="FPL-calendario">
      <div className="FPL-calHead">
        {[0, 1, 2, 3, 4, 5, 6].map(i => <Skel key={i} className="FPL-skelDiaHead" />)}
      </div>
      <div className="FPL-calGrid">
        {Array.from({ length: 35 }, (_, i) => <div key={i} className="FPL-skelCelda" />)}
      </div>
    </div>
  </div>
);

export default SkeletonPlaneacion;
