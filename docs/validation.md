# Validación de implementación

Estado: comprobación técnica y revisión de reglas; **no validación clínica externa ni prospectiva**.

Comprobación tras la revisión clínica del 20/12/2026: **383 pruebas automatizadas superadas** y compilación TypeScript/Vite correcta (`clinical.test.ts`: 199, `audit-2026-12.test.ts`: 112, `safety-followup.test.ts`: 15, `note.test.ts`: 14, `risk-followup.test.ts`: 13, `treatment-followup.test.ts`: 11, `clinical-review-2026-12.test.ts`: 10, `medication-options.test.ts`: 9).

Comprobación previa tras la auditoría clínico-técnica del 02/12/2026: **330 pruebas automatizadas superadas** y compilación TypeScript/Vite correcta (`clinical.test.ts`: 199, `audit-2026-12.test.ts`: 108, `note.test.ts`: 14, `medication-options.test.ts`: 9). Se conservan las pruebas anteriores; cuatro aserciones se actualizaron porque fijaban el comportamiento corregido (factor aislado y LDL ≥190 ya no excluyen SCORE2; rosuvastatina 40 mg con FGe <60 pasa de aviso a contraindicación; diálisis con tratamiento previo tiene plan específico). Las 101 pruebas iniciales de la auditoría se ejecutaron también contra el código anterior: 48 fallaban, lo que confirma que detectan los defectos corregidos. Detalle de hallazgos en [audit-2026-12.md](audit-2026-12.md).

## Comprobación de interfaz

Revisión del flujo en dos pantallas en Chromium, a 1440 × 1000 y 390 × 844 píxeles (simulación de móvil, no dispositivo físico). Se inspeccionaron capturas de datos, resultados y catálogo. No se observó desbordamiento horizontal, tampoco al desplegar el simulador.

Se comprobaron navegación y conservación de edad/LDL al editar, ejemplo ficticio, reinicio, fuentes auxiliares, SCORE2 calculado y manual, entrada con coma decimal, campos condicionales de diabetes/ERC, errores de HDL y rango manual, y contenido/copia del resumen al portapapeles del navegador de prueba. Un error de Lp(a) dentro de un desplegable cerrado lo abre, enfoca el campo y mantiene la pantalla de datos; cambiar la unidad vacía el valor.

Casos de seguridad del flujo: basal desconocido con LDL actual 50 mg/dL en prevención secundaria mantiene el objetivo sin verificar y suspende estimaciones; intolerancia completa excluye estatinas; la contradicción con una pauta estatínica permanece visible en resultados; objetivo cumplido no muestra el catálogo como intensificación; embarazo, hepatopatía activa y diálisis suspenden opciones y simulación; los datos incompletos permiten consultar el resultado parcial sin desbloquear fármacos. El simulador empieza sin selección y la combinación ezetimiba/bempedoico conserva su cálculo desde el basal.

La revisión documental independiente del catálogo contrastó cada dosis, vía, intervalo e intensidad con los originales enlazados en el método clínico. Se corrigió la atribución de síntomas tendinosos a la ficha de Nilemdo: el aviso enlazado ahora se refiere a síntomas musculares con estatinas. Esta revisión se limita al contenido añadido, no acredita vigencia integral ni validación clínica externa.

Tras la auditoría se comprobó el build de producción en Chromium (1280 × 900 y 390 × 844): opciones de rosuvastatina deshabilitadas con FGe 25 y sin seleccionarse al forzar el clic; avisos de VIH y de simvastatina 40 mg + ácido bempedoico en pantalla y en la nota; copia al portapapeles idéntica a la nota; aviso de formato ambiguo al escribir «1.200»; PA diastólica 112 mmHg → riesgo alto; Lp(a) 450 nmol/L con aviso de valor muy elevado; sin desbordamiento horizontal ni errores de página; y recarga sin conexión servida por el *service worker*.

## Pruebas automatizadas

Ejecutar `npm test`. Las pruebas usan casos sintéticos. Cubren:

- SCORE2/SCORE2-OP calculados: ejemplos resueltos de los suplementos originales (SCORE2 en las cuatro regiones; riesgo sin calibrar de SCORE2 y SCORE2-OP), 18 casos de referencia de MDCalc y el ejemplo publicado de U-Prevent, con ambos sexos, tabaquismo y las cuatro regiones; cambio de modelo entre 69 y 70 años; datos incompletos, HDL-c ≥ colesterol total, valores fuera de rango, lípidos bajo tratamiento y PA sistólica ≥180 o CT >310 mg/dL.
- Cortes 2/10/20 %, incluidos valores inmediatamente adyacentes; edades 40/70/89 y exclusiones.
- Entrada manual: confirmación del origen y la región de SCORE2; bloqueo de resultados calculados bajo tratamiento.
- Prioridad de ASCVD, HF, factores aislados, diabetes y ERC frente al score.
- FG a ambos lados de 30 y 60; ERC conocida frente a dato aislado; información incompleta.
- Diabetes: edad, duración, lesión de órgano, número de factores, DM1 de inicio precoz y frontera >20 años.
- LDL basal ≥190, ausencia de basal, reducción ≥50 % y objetivo absoluto estricto.
- Diferencia entre descenso total desde basal y descenso adicional desde actual.
- Umbrales de inicio en cada categoría y prevención secundaria.
- Lp(a) en cada unidad, valores exactos de umbral, ausencia de conversión o reclasificación automática.
- Combinaciones farmacológicas publicadas, no suma de efectos ni reconstrucción del basal.
- Suspensión de la ruta en situaciones especiales; intolerancia completa; objetivo ya alcanzado; SCA.
- Entrada numérica con coma decimal y rechazo de notaciones ambiguas, incluido el separador de miles («1.200»).
- Auditoría 02/12/2026: contraindicaciones renales de rosuvastatina en los límites 30 y 60; simvastatina con VIH y con ácido bempedoico; pitavastatina y pravastatina; diálisis (iniciar frente a mantener); PA diastólica 109/110; factor aislado como suelo con SCORE2 ≥20 %; objetivo conjunto con basal 110 y reducción exacta del 50 % con decimales; respuesta observada menor que la esperada o LDL actual mayor que el basal; SCA sin tratamiento previo con basal 100/110; hueco de diabetes de la tabla 3; Lp(a) 180/430; SCORE2 manual 1,996/9,996/19,996 %; control al cambiar a «mantener»; aviso de cortes por edad; copia al portapapeles con y sin Clipboard API.
- Presentación de opciones: filtros de intolerancia en todos los componentes, selección incompatible sin sustitución automática, catálogo vacío con bloqueos o datos pendientes, y consulta educativa con objetivo cumplido o indicación de hábitos.
- Revisión clínica 20/12/2026: LDL actual ≥190 mg/dL bajo tratamiento con basal desconocido; HF aislada con diabetes, factor aislado grave o ERC; recordatorio de albuminuria en ERC 30–59; avisos de HDL-c >90 mg/dL, predictores fuera de rango y redondeo limítrofe de HeartScore; coherencia de aclaramiento de creatinina en pitavastatina 4 mg, pravastatina y ácido bempedoico con traslado de avisos renales graves a la nota.

## Qué queda fuera de estas pruebas

Los porcentajes de la figura 2 y las clases de recomendación de 2025 no pudieron recontrastarse el 02/12/2026 porque la fuente no fue accesible; las pruebas bloquean los valores vigentes, pero no los validan. No prueban que un paciente real haya sido clasificado correctamente a partir de su historia, la integridad de la historia aportada, la eficacia individual de una combinación, todas las fichas técnicas, las interacciones completas o la elegibilidad de financiación. Las pruebas de SCORE2 comprueban la implementación de las ecuaciones publicadas; no validan el modelo en población española ni resuelven la discrepancia de escalas del suplemento de SCORE2-OP descrita en el método clínico.

## Revisión clínica antes de uso asistencial

Se requiere evaluación independiente con casos representativos, contraste con los calculadores oficiales cuando correspondan, revisión por un profesional del alcance y excepciones, y aprobación institucional si se integra en práctica asistencial. El código y las fuentes permiten revisar cada regla. La compilación y las pruebas unitarias, por sí solas, no equivalen a esa aprobación.

## Despliegue

La compilación local y la publicación en GitHub Pages se verifican por separado. El único workflow de publicación es `pages.yml`, que prueba, compila y sube `dist/`. Tras un push autorizado, comprobar tanto su ejecución como el HTML y los recursos servidos; superar las pruebas locales no demuestra que los cambios estén publicados.
