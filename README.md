# Menú Virtual + Panel del Gerente

Menú digital para restaurantes. El cliente pide desde su celular, el mesero
solo se acerca a leer la comanda en pantalla, y el dueño controla todo
desde su propio panel.

Sin servidor, sin base de datos, sin costo mensual de hosting.
El sitio completo pesa **1.7 MB**.

---

## Cómo venderlo a otro restaurante

1. **`js/menu-data.js`** — nombre del local, horario, WhatsApp, categorías,
   platos y precios.
2. **`img/productos/`** — las fotos de los platos, y luego:
   ```bash
   python scripts/comprimir-fotos.py
   ```
3. **La clave del panel:**
   ```bash
   node scripts/generar-clave.js "LaClaveDelCliente"
   ```
   y se pegan en `menu-data.js` las dos líneas que imprime.
4. **La vista previa y los iconos:**
   ```bash
   python scripts/generar-imagenes-sociales.py
   ```
5. **Las etiquetas de `index.html`** — título, descripción y las URL absolutas
   de `og:url`, `og:image` y `canonical`. **Esto es lo único que hay que editar
   a mano**, porque los buscadores y WhatsApp no ejecutan JavaScript y no
   pueden leer `menu-data.js`. Si se olvida, el link compartido mostrará el
   nombre del restaurante anterior.
6. `manifest.json` y los `manifest-*.json` — nombre y nombre corto de cada
   aplicación instalable.
7. **Las cuentas del local** — una por celular, y sus identificadores en
   `js/menu-data.js` (lista `EQUIPO`) y en `firebase-rules.json`. Es lo que
   hace que la cocina no pueda tomar pedidos ni el asador ver la venta del
   día. Los pasos están en [FIREBASE.md](FIREBASE.md).

El resto (carrito, comanda, panel, juegos, tracker) se adapta solo.

### El sitio no depende de nadie

La fuente y los iconos se sirven desde el propio sitio, no desde Google ni
Cloudflare. Font Awesome completo son ~250 KB; recortado a los 66 iconos que
usa el sitio son unos 8 KB. Ver la primera pantalla del menú cuesta **119 KB**,
y las fotos bajan solas a medida que el comensal hace scroll.

Si algún día agregas un icono nuevo, hay que volver a generar el recorte —
si no, no se va a ver.

### Comprimir las fotos del cliente nuevo

Las fotos que manda un restaurante suelen pesar 2–3 MB cada una. Hay que bajarlas
o el menú no carga con datos móviles:

```bash
python scripts/comprimir-fotos.py
```

Convierte todo a WebP a 1000 px. En este proyecto bajó de 30.67 MB a 1.52 MB
(95 % menos) sin diferencia visible en pantalla.

Además deja **todas las fotos de plato en 4:3**, que es la proporción de las
tarjetas. Cuando una foto viene más panorámica, en vez de recortarla le estira
el borde del fondo: así no se pierde el bol de ensalada ni los patacones de las
orillas, que es justo lo que se cortaba antes.

---

## Qué hace cada archivo

| Archivo | Para qué sirve |
|---|---|
| `index.html` | El menú. Se dibuja solo desde los datos. |
| `comanda.html` | **Tomar pedido y cobrar.** El celular del mesero. |
| `parrilla.html` | Lo que ve el asador: solo proteínas. |
| `cocina.html` | Lo que ve la cocina: el pedido entero y los cubiertos. |
| `servir.html` | Todas las mesas de un vistazo: cuántos cubiertos y en qué orden. |
| `panel.html` | Panel privado del dueño. |
| `js/menu-data.js` | **Lo único que se edita por restaurante.** |
| `js/servicio.js` | El sistema de comandas: mesas, tandas, códigos, cuenta. |
| `js/comanda.js` | Lógica de la pantalla de tomar pedido. |
| `js/estacion.js` | Lógica compartida de la parrilla y la cocina. |
| `js/store.js` | Guarda cambios de precio y estadísticas. |
| `js/app.js` | Dibuja el menú y el carrito del comensal. |
| `js/panel.js` | Lógica del panel del gerente. |
| `js/tracker.js` | Aviso de "tu pedido va en camino". |
| `js/games.js` | Juegos para la espera. |
| `js/pwa.js` | Registra el ayudante y enciende el botón de instalar. |
| `js/aviso.js` | Apunta el aparato para recibir avisos con la app cerrada. |
| `portero/` | El portero: la puerta de los comensales y quien manda los avisos. Corre en Cloudflare. [Su manual](portero/LEEME.md). |
| `scripts/avisar.js` | Cifra y firma un aviso. Web Push a mano, sin librerías. |
| `scripts/enviar-aviso.js` | Mandar un aviso a mano, para probar. |
| `sw.js` | El ayudante: deja instalar las pantallas y guarda lo ya bajado. |
| `manifest.json` | El menú del comensal, como aplicación. |
| `manifest-cocina.json` · `-parrilla` · `-comanda` | Una aplicación por pantalla. |
| `firebase-rules.json` | **Quién puede tocar qué.** La seguridad de verdad. |
| `scripts/probar.js` | Comprobaciones antes de subir. `node scripts/probar.js` |
| `scripts/reglas.js` | Ejecuta `firebase-rules.json` como Firebase, para que las pruebas usen las reglas de verdad. |
| `scripts/poner-limites.js` | Pone en las reglas los minutos de cambio total y las tandas protegidas que dice `js/menu-data.js`. |

---

## Instalar las pantallas como aplicación

Las tres pantallas de servicio se instalan por separado y cada una abre
la suya. No es un adorno: una pestaña de Chrome se pierde entre las otras
doce, se cierra sin querer y en Android es de las primeras que el sistema
mata cuando le falta memoria. Instalada tiene su icono y el sistema la
trata como la herramienta con la que se trabaja.

**Cómo se instala:** se abre la pantalla en Chrome y sale un botón azul
abajo, *"Instalar la cocina en este aparato"*. Si no sale, Chrome todavía
no considera que se use bastante — está también en el menú de los tres
puntos, como *"Instalar aplicación"*.

Cada una tiene su propio icono y su propio color, porque tres iconos
iguales en la misma pantalla de inicio son tres iconos inservibles:

| Pantalla | Icono | Color |
|---|---|---|
| Cocina | sartén y olla | amarillo |
| Parrilla | llama | naranja |
| Comanda | lápiz | azul |

Los dibuja `python scripts/generar-iconos-app.py` con el mismo símbolo que
lleva la pantalla en su cabecera, sacado de la misma fuente que usa el
sitio. Solo hay que volver a correrlo si cambia un color o un símbolo.

## Avisos que despiertan el celular

El aviso sonoro de la cocina **solo suena con la pantalla encendida y la
aplicación a la vista**. No es un descuido y no se puede arreglar desde la
página: si Android congela la aplicación, no queda nada corriendo que
pueda sonar. Con el celular en el bolsillo, no se entera nadie.

Lo único que despierta un celular dormido es un aviso que llegue de fuera.
Eso lo reparte Google y va cifrado y firmado, para que no lo pueda usar
cualquiera.

Los manda **el portero**, el mismo programa de Cloudflare por el que pasan los
comensales. Cómo se monta está en [portero/LEEME.md](portero/LEEME.md). Si
`PUSH.clave` se deja vacío no pasa nada: todo sigue igual que antes, solo que sin
avisar con el celular guardado.

### Qué le suena a quién

| Pasa esto | Le suena a |
|---|---|
| Un pedido nuevo o corregido | la **parrilla**, si lleva algo suyo; la **cocina**, si lleva algo que emplatar |

A nadie más: solo a quien tiene un plato que hacer. Lo que piden los comensales y la
campana salen en la pantalla del mesero, como siempre.

Anular un pedido no avisa: funciona como siempre. Si hay varios esperando se
juntan en un solo aviso que dice cuántos son, y al abrir la pantalla se quitan.
Con esa pantalla a la vista ya suena ella, y el aviso sale mudo.

El celular del mesero avisa **cuando el pedido ya está en la nube**, y no manda el
texto: dice qué comanda mirar, y el portero la lee con el permiso de ese mesero. Así
un desconocido no puede hacer sonar la cocina. Lo que escribe un comensal tampoco
sale en un aviso: solo la mesa y cuántos platos.

**Es una ayuda, no la garantía.** Si un aviso no sale, el pedido ya está en la nube y
las pantallas abiertas suenan igual. La cocina y la parrilla deberían seguir con su
pantalla encendida; el aviso es para cuando no lo está.

### Apuntar un celular

Se abre la parrilla o la cocina, se entra con la cuenta, y encima de los pedidos sale
un botón amarillo: **"Pulsa aquí para activar las notificaciones"**. Hay que tocarlo —
la página no puede preguntar sola, porque Chrome le contesta que no automáticamente y
ese "no" ya no se deshace sin ir a los ajustes del sistema.

**Si la pregunta se cierra sin contestar** no pasa nada: el botón lo dice y vuelve a
preguntar. Pero si se cierra varias veces, **Chrome la bloquea por su cuenta** unos
días, y desde la página ya no hay cómo preguntar. Entonces el botón enseña los pasos
para permitirlas en ese aparato, y en cuanto se permiten se activan solas.

**Y en cuanto se acepta, se prueba:** a los diez segundos llega uno. Hay que apagar
la pantalla y guardarlo; si suena así, funciona. El botón
dice si Google la entregó: si la entregó y no sonó, es el celular el que la frena.
Para repetirla se toca el botón verde.

- **iPhone:** solo con la aplicación en la pantalla de inicio (*Compartir → Agregar a
  inicio*) y abierta desde ese icono. El botón lo dice.
- **Android que no suena:** *Ajustes → Aplicaciones → Chrome → Batería → Sin
  restricciones*, y revisar que no esté en *No molestar*.
- **Suena, pero no después de deslizar la aplicación:** hay marcas (Xiaomi, Oppo,
  Realme, Vivo, Huawei, Tecno, Infinix) que al deslizarla la apagan entera, con el
  Chrome que recibe los avisos. Se arregla encendiendo *Inicio automático* para Chrome.
  Desde la página no se puede ver ni cambiar; si no hay cómo, se sale con el botón de
  inicio en vez de deslizar.
- **Un celular apagado o sin internet no recibe nada.** Al volver le llega lo de la
  última media hora.

Cada aparato queda apuntado **bajo el papel de quien entró**. Si en el mismo celular
entra otra persona, cambia solo; al salir de la cuenta, deja de recibir. El gerente
recibe lo de la última de las dos pantallas que abrió.

### Por qué está escrito a mano

Hay una librería de Google que hace esto, pero son ~150 KB que habría que
traer de su CDN — y este sitio no le pide nada a nadie: la fuente, los
iconos y hasta el acceso a Firebase están hechos aquí.

Resulta que no hace falta. Un aviso a Chrome en Android llega **por FCM de
todas formas**; la librería solo cambia cómo se habla con esa tubería. Con
el estándar Web Push, que el navegador ya trae, el resultado es idéntico,
no hay nada que configurar en la consola de Firebase y el sitio no crece
ni un byte.

`portero/sobre.mjs` implementa los tres RFC (8188, 8291, 8292) en unas cien
líneas (`scripts/avisar.js` es lo mismo para Node), y está **comprobado byte por byte contra el ejemplo oficial del RFC
8291**. Esa prueba importa más de lo que parece: si el cifrado se desviara
aunque fuera un byte, Google aceptaría el aviso y contestaría que todo
bien, pero el celular no lo podría abrir y lo tiraría sin decir nada.

### Qué hace y qué NO hace el ayudante

`sw.js` guarda lo que ya se bajó para que una pantalla abierta sobreviva a
un corte de wifi. Guarda cada cosa distinto:

- **el HTML, siempre por red** — una tablet con el código de hace tres
  semanas es peor que una que tarda medio segundo más;
- **los `.css` y `.js` marcados con `?v=`, de lo guardado** — no pueden
  cambiar sin cambiar de dirección;
- **las fotos y las fuentes, lo guardado ahora y lo nuevo para la próxima.**

**Lo que no toca, y es lo más importante: nada que vaya a Firebase.** Ni
los pedidos, ni la sesión, ni el canal por el que llegan las comandas. Ese
canal es una conexión que se queda abierta horas; un ayudante que
intentara guardarla dejaría a la cocina sin recibir pedidos y sin un solo
mensaje de error. `probar.js` lo comprueba en cada corrida.

---

## El sistema de comandas

Reemplaza el cuaderno y los dos papeles (el del asador y el de la cocina).
Lo que se escribe una vez sale al mismo tiempo a las tres pantallas.

### El código del pedido

```
   M3 · 2PO 1CA
   │    └──────┴─  lo que se pidió
   └───────────── mesa 3

   se lee: "mesa tres, dos pollo, una carne"
```

Solo la parrilla lleva abreviatura, que es lo que más se pide y lo que el
asador lee con las manos ocupadas:

```
   PO  Pollo asado      X2   Mixto 2 carnes      JPO  Junior de pollo
   CA  Carne asada      X2E  Mixto 2 especial    JCA  Junior de carne
   CH  Chuleta          X3   Mixto 3 carnes      JCH  Junior de chuleta
   CO  Costilla         X3E  Mixto 3 especial
   MA  Matambre
```

`M3 · 2PO 2JPO` es una familia: dos pollos y dos juniors. El junior de
hornada y los apanados no llevan sigla porque no son de parrilla — salen con
su nombre.

### Dos nombres para el mismo plato

En la carta se vende **Mixto 2 Carnes**, que es lo que el comensal entiende.
Puertas adentro ese mismo plato es **Mixto 2 Proteínas**, que es como se habla
en la cocina. Se declara con `interno` en `menu-data.js` y lo usan la comanda,
la cocina, la parrilla, servir y el panel — **la carta del comensal no**.

Un plato sin `interno` se llama igual en los dos lados, así que no hay que
declarar nada para los otros cuarenta y pico.

Se resuelve **por el plato y no por lo que quedó escrito en la comanda**: el
nombre se guarda tal como estaba el día del pedido, y si el gerente lo cambia,
lo viejo seguiría diciendo lo de antes. El de repuesto es ese texto guardado,
para lo que ya no está en el menú — las bebidas de la tienda, por ejemplo.

### Fiar

Muy poca gente, pero la hay: se lleva el plato y paga después. En la pantalla
de cobrar, debajo de Efectivo y Transferencia, un botón chico y punteado —
**Fiar, paga después**. Pide el nombre y **sin nombre no pasa**: un "debe
$7.50" sin dueño no se puede cobrar nunca.

**Fiar es un cobro con otra forma de pago.** La mesa se cierra y queda libre
—la gente se fue, negarlo sería mentirle a la pantalla— y la venta se anota el
día que pasó, que es cuando salió la comida de la cocina. Lo que queda aparte
es la deuda, con nombre, con lo que se comió y con **quién la autorizó**: en
tres semanas nadie se acuerda, y sin eso la única salida es preguntar a todos.

El mesero puede fiar; **la lista de quién debe la lee solo el gerente**. Cuando
pagan, la deuda desaparece — la venta ya estaba contada, así que no se suma
otra vez.

La deuda **no se borra al vaciar el servicio**: `servicio/fiados` no está entre
las ramas que se limpian.

### La contabilidad no se borra

Los pedidos son pesados y temporales; la cuenta es diminuta y para siempre:

```
   una mesa completa, con notas y horas ...... 1 200 bytes
   lo que aporta a la contabilidad ..........     ~30 bytes
```

Un día resumido pesa unos 2 KB; diez años son 7 MB. Por eso `/contabilidad`
guarda **un resumen por día** que no se borra nunca, aunque el servicio se
vacíe cada noche.

**La regla que lo hace correcto:** una comanda está *viva* o está *contada*,
nunca las dos cosas. Vaciar el servicio es el momento exacto en que pasa de una
a otra, así que no se puede contar dos veces ni aunque se vacíe tres veces en
un día.

Y un candado: **si no se pudo apuntar, no se borra nada.** Es la única función
del sistema que se niega a hacer su trabajo. Perder la contabilidad de una
noche por un wifi flojo no tiene arreglo después.

### Contabilidad de platos

Pestaña del panel con **lo que salió de la cocina y de la parrilla**, contado
plato por plato y agrupado por categoría. Hoy, dos días o la semana.

**No cuenta las bebidas ni las porciones de guarnición** —arroz, menestra,
patacones, plátano—. No es un descuido: meter cuarenta colas en la misma tabla
esconde justo lo que se quiere mirar. Las porciones de **proteína** sí entran,
y los juniors también.

**Y el dinero sigue la misma regla que la tabla.** Lo vendido que sale arriba
es lo que suman las filas de abajo, ni un centavo más: el gerente saca la
calculadora y le tiene que dar lo mismo. Antes ahí salía la caja entera —con
bebidas y porciones—, la resta no cuadraba con nada de lo que se veía y
parecía plata perdida. La caja del día se sigue guardando entera en el
resumen; lo que no se hace es enseñarla aquí al lado de una tabla que no la
explica.

**Día por día.** Los totales dicen cuánto se vendió; la lista de días dice
*cuándo*. Es la que contesta "¿por qué el martes fue flojo?", y esa pregunta
solo se puede hacer con los días separados. Tocar un día deja la pantalla
mirando solo ese, con un cartel que lo avisa y la salida al lado.

Debajo, las **proteínas desarmadas**: un mixto es un plato pero son dos o tres
proteínas, y de la nevera salieron dos o tres. Las dos cuentas son verdad y
responden preguntas distintas — cuánto se vendió, y cuánto hay que comprar.

### Gastos

La libreta del gerente. Sale a comprar y anota de pie, en la calle, con una
mano: **en qué gastó y cuánto**. Eso es todo lo que se le pide — la fecha la
pone el reloj y no hay categorías, ni forma de pago, ni nada que elegir. Un
formulario de cinco casillas por cada compra se abandona a la semana, y una
libreta abandonada no vale nada.

**Los nombres se aprenden solos.** Escribe "Carnicería" una vez; a partir de
ahí le aparece como botón y a la segunda compra anota sin teclear una letra:
toca el nombre, pone el número, listo. No hay lista que mantener en ninguna
parte — los nombres *son* el historial. Manda el que más se repite, y de dos
formas de escribirlo —"Carnicería" y "carnicería" son el mismo sitio— gana la
que más veces usó, no la última: un resbalón con la mayúscula no le cambia el
botón que lleva un mes viendo igual. Si borra todo, los botones desaparecen,
que es lo honesto.

Arriba, **hasta dónde mirar**: hoy, la semana, el mes o todo, con el total del
periodo. Debajo, **cómo partirlo**, que es otra pregunta:

**Día por día** — cada día con sus compras a la vista. Es la de todos los días:
se entra a anotar y se ve lo que va del día. Tocar la equis de una compra la
borra, preguntando con el nombre y el monto dentro — dos filas seguidas pueden
decir lo mismo y borrar la equivocada no se deshace.

**Semana por semana** — cada semana con su total, partida en sus días: el día,
cuántas compras y cuánto. Contesta "¿qué semana se me fue la mano?", que con
los días sueltos no se puede ver. Los días salen cerrados a propósito: un mes
entero desplegado son ochenta renglones. **Tocar un día abre lo que se compró**
ese día, con su equis para borrar; volver a tocarlo lo cierra, y solo hay uno
abierto a la vez.

La semana va de **lunes a domingo**, que es como cuenta la gente aquí y deja el
fin de semana —cuando más se vende y más se compra— junto al final en vez de
partido en dos. Se rotula "Esta semana", "Semana pasada" y de ahí para atrás
por fechas: *3 – 9 ago*.

**Lo vendido no se enseña al lado.** Se pensó y el dueño dijo que no: esta
pantalla es para anotar lo que salió, no para sacar una cuenta de ganancia que
no sería cierta — faltan arriendo, sueldos y luz.

**Viven en su propia rama, no dentro de `contabilidad/$dia`.** Ahí el cierre
del día reescribe el día entero de una sola vez, así que meter los gastos
dentro sería verlos desaparecer cada noche al vaciar el servicio, sin que
nadie entendiera por qué. Van en `/gastos/2026-08-14/<id>`, partidos por día,
y se guardan en el celular antes de subirse: el mercado y la carnicería son
justo donde no hay señal.

### Una libreta, dos manos

La escriben el **gerente y el asador**. Es una sola y no una por persona: los
dos compran para el mismo local —el gerente el mercado, el asador la carne y
el carbón— y partirla en dos haría falso el único número que importa, que es
cuánto salió en total. Los dos ven todo lo anotado y el total sale sumado.

**Cada gasto va firmado** con el correo de quien lo anotó. En la pantalla, la
firma se enseña solo cuando **no** fue quien está mirando: lo propio no
necesita etiqueta —ya sabe que fue él— y ponérsela a todo llenaría la lista de
su propio nombre repetido. Del correo se enseña lo de antes de la arroba.

**Cada uno borra lo suyo; el gerente borra cualquiera.** No es desconfianza:
es que borrar no se deshace, y el asador buscando su compra de carbón no tiene
por qué poder llevarse por delante el mercado del gerente. Al gasto ajeno se
le deja el hueco donde iría la equis, para que la columna de los montos no
baile de fila en fila.

Y esto **no se sostiene escondiendo un botón**. La regla `gastos` de
`firebase-rules.json` compara el `quien` guardado contra `auth.token.email` del
lado del servidor, así que el asador no puede borrar lo ajeno ni escribiendo la
petición a mano. La pantalla solo evita ofrecerle un botón que la nube va a
rechazar.

Un efecto de eso: **un gasto sin firmar no se anota**. Si la sesión se quedó
sin correo, la pantalla pide salir y volver a entrar en vez de guardarlo aquí
y que la nube lo rechace para siempre.

Si se toca quién entra a esta pestaña, hay que tocar **tres** sitios:
`PESTANAS` en `js/panel.js`, `puedeVerGastos()` en `js/servicio.js` y la rama
`gastos` de `firebase-rules.json`. Las dos primeras ordenan la pantalla; **la
tercera es la única que decide**, y sin ella lo demás es decoración.

### Lo que no se anuncia

Los **platos para niños** (los juniors) están en la carta del comensal, pero
**escondidos**: al final de todo, después de las bebidas, en una línea cerrada
que dice *"¿Vienes con niños? Ver platos para niños"*, y al abrirla, *"Son
platos solo para niños: porciones pequeñas"*. Son porción de niño y valen
menos: puestos a la vista, un adulto pide el junior, come menos y el local gana
menos. Por eso tampoco salen en las categorías de arriba, ni en las
sugerencias, ni en la ruleta de "¿Qué pido hoy?".

Si alguien los pide igual, en su pedido se lee *porción para niño*; si solo
pidió eso, se le recuerda su plato (*"¿Y para ti?"*); y al mesero, al revisar
el pedido, le sale *"confirma que es para un niño"*.

Se hace con `infantil: true` en la categoría. Para que algo exista y **no salga
de ninguna forma** en la carta —la tarrina, un precio especial— es
`soloMesero: true`: se puede pedir desde la comanda y el gerente le edita el
precio, pero el comensal no lo ve. Si se prefiere que los juniors vuelvan a ser
solo para el mesero, basta con cambiarle una palabra por la otra.

Los platos de cocina salen con su nombre (`M6 · 1 Camarón Ajillo`): nadie va a
decir "un ka-jota" en voz alta.

**Cada tanda tiene su código**, igual que cada renglón nuevo del cuaderno. La
primera de la mesa 3 es `M3`, la segunda `M3b`, la tercera `M3c`. Todas se
suman a la misma cuenta. Así el código nunca queda mintiendo cuando el pedido
crece a mitad de comida.

Las modificaciones **no** van dentro del código — comprimirlas lo volvería
ilegible. Van escritas debajo, en palabras.

### Lo que hay en la nevera

El gerente pone en el panel **"hoy hay 12 pollos"** y de ahí sale todo. Se
cuenta **por producto, no por plato**: del mismo pollo salen el asado, el
apanado, el junior y la porción. Puesto plato por plato, cuatro números de 12
dejarían vender 48 pollos que no existen.

Un plato que comparte producto lo dice con `usa` en `menu-data.js`, o en **Proteína
o plato base** si se creó desde el panel. El que no
dice nada **es su propio producto**, así que se le puede poner número a
cualquier cosa de la carta sin declarar nada. Los mixtos no lo llevan: sus
carnes se escogen al tomar el pedido, así que descuentan de lo que el mesero
eligió.

**Cuántos quedan no se guarda en ningún lado — se resta.**

```
   quedan  =  lo que puso el gerente  −  lo pedido desde que lo puso
```

Tres razones, y las tres importan:

- Un contador que bajan cinco celulares a la vez miente la noche que dos
  meseros toquen al mismo tiempo. Una resta da igual en los cinco.
- **Anular un pedido devuelve el pollo solo**, sin código que lo sume.
- Las reglas de la nube no dejan otra cosa: `/menu` solo lo escribe el
  gerente, y así debe ser.

**El número de ayer no vale hoy.** Si no se vuelve a poner, el stock vence y
todo se vende sin límite. Al revés, el local abriría un jueves sin poder
vender pollo porque el domingo se acabó, y nadie entendería por qué.

**Se guarda a la primera.** Con Enter, con el botón **Guardar** o al pasar a otra
casilla, y al lado dice cómo va: *Sin guardar*, *Guardando…*, *Guardado* o por qué
no se pudo. Si la señal se corta, lo sigue intentando solo; lo que se acaba de
escribir no lo pisa un número viejo que llegue tarde de la nube.

> Antes había que ponerlo varias veces, y la causa era una: cada número guardado
> volvía a dibujar la lista entera. Al pasar del pollo a la carne eso ocurría
> justo antes de entrar en la casilla nueva, que dejaba de existir con el dedo
> encima. De cuatro números seguidos se guardaban dos. Ahora la lista se dibuja
> una vez y solo cambia lo que cambió.

**Son dos candados independientes**, que es lo que hacía falta:

| Pasa esto | Cae |
|---|---|
| Quedan 0 pollos | El asado, el apanado, el junior y la porción |
| Se acabó la apanadura (botón **Agotado**) | Solo el pollo apanado |

**El borrador aparta.** Con tres pollos y dos ya escritos en el pedido, queda
uno — aunque todavía no se haya enviado. El cliente ya los pidió.

**Lo que se acabó no se esconde, se apaga.** Un botón que desaparece deja al
mesero buscándolo; uno apagado le contesta lo que le acaban de preguntar en
la mesa.

#### Dos tomando pedido a la vez

El agujero que encontró el dueño probando: el mesero y el asador ven 6 costillas
cada uno, los dos anotan 6, los dos envían. Salían **12 a la parrilla existiendo
6**.

Y los dos celulares tenían razón. Un pedido a medio escribir no existe para
nadie más —ni debe: el cliente todavía está decidiendo— así que ninguno podía
ver al otro. **La resta protege del error de una persona, no de dos a la vez.**

Faltaba preguntar al final. Antes de escribir nada, `revisarStock()` le pide a
la nube lo último que hayan mandado los demás, vuelve a contar y **recorta lo
que ya no existe**.

Se recorta, no se rechaza el pedido entero: las bebidas y el pollo del mismo
pedido no tienen la culpa, y la mesa no puede quedarse sin nada porque faltara
una costilla. Lo que se cayó sale en un aviso que **no se va solo** — hay que
volver a la mesa a decirlo.

Queda un hueco de milisegundos, si los dos tocan Enviar en el mismo instante.
Cerrarlo pedía apartar la costilla en la nube, con otra vuelta a Firebase en
cada envío; se decidió no hacerlo, porque el caso real es el de los minutos.

Y si no hay línea se manda igual: quedarse sin tomar el pedido por no poder
comprobar sería peor que el riesgo, y la pantalla ya avisa cuando está sin
conexión.

#### El espejo del comensal

El celular del cliente **no puede contar**: para restar habría que leer las
comandas, que son los pedidos de las otras mesas. Así que el celular del que
toma el pedido publica cuántos quedan en `/stock` —público de leer, escribible
solo por quien toma pedidos— y la carta lo muestra: `Quedan 3`, y solo de 5
para abajo. Si el espejo se atrasa no se vende de más, porque el pedido del
comensal pasa igual por el mesero.

### Servir el plato de otra forma

Quitar no alcanzaba. El comensal puede pedir su plato **solo con patacones y
ensalada**, y eso en una parrillada no se puede armar quitando: los patacones
no están ahí para quitarlos, hay que ponerlos.

Se declara en `menu-data.js`, lista `CAMBIOS`, **por el resultado** y no por
lo que se quita ni por lo que se pone:

```js
{ id: 'pat', etiqueta: 'Solo patacones y ensalada', deja: ['patacones', 'ensalada'] }
```

Así una sola línea sirve para toda la carta: a una costilla se le van el
arroz, la menestra y el plátano y entran los patacones; a un pescado, que ya
viene con patacones y ensalada, solo se le va el arroz. Otra forma de servir
mañana es una línea más, no código nuevo.

Solo se ofrece en platos que alguien se sienta a comer (`cubierto: true`) y
que traigan acompañantes — una porción de patacones no puede venir "solo con
patacones y ensalada".

Es **excluyente** con las fichas de "sin ...": o se le quita algo a como
viene el plato, o se sirve de otra forma. Tocar una apaga la otra, para que a
la cocina no le lleguen pedidos a medio armar.

**El precio no cambia.** Una costilla con patacón y ensalada se cobra $5.50,
igual que la normal. Es decisión del local, y cuesta: los patacones valen más
que el arroz y la menestra que reemplazan.

En la parrilla no se muestra. Al asador no le cambia nada — él saca la
proteína igual. La que necesita leerlo es la cocina, que es la que emplata.

### Cada plato con lo suyo

En la misma mesa piden, en el orden que quieran, una carne para servirse con
frejol, otra para llevar con lenteja y otra con patacones y ensalada. Cada una
es un plato distinto y así tiene que llegar a la cocina.

Antes no se podía sin un orden. Dos carnes iguales se juntaban en una fila
—"2 Carne Asada"—, y lo que se le marcaba a la fila se lo llevaban las dos:
marcar "para llevar" una se llevaba también la otra, y la tarrina se cobraba
dos veces. La única salida era configurar cada plato antes de agregar el
siguiente.

**Ahora la hoja de un plato cambia uno solo.** Si la fila tiene varios, el que
se toca se separa —justo debajo— y solo cambia él; la hoja lo dice: *Cambias
solo este plato. Los otros 2 siguen como estaban.* Si se cierra sin cambiarle
nada, vuelve con los suyos. Así da igual escribir `3c` de un tirón y después
arreglar cada una, o ir plato por plato.

Una fila sigue siendo **platos iguales**: el código, la cuenta, la tarrina, la
cocina y la parrilla los cuentan igual que siempre. El **+** de una fila suma
otro plato igual, con todo lo suyo.

### De qué es la menestra

Se preguntaba en la mesa —*"¿lenteja o frejol?"*— y se escribía a mano: *"3 de
lenteja"*. Lo que no se escribía salía de frejol, así que un olvido no se notaba
en ningún lado: salía frejol y nadie se enteraba de que nadie había preguntado.

**Se pregunta al final**, que es como se pregunta en la mesa: con el pedido ya
tomado, justo antes de enviar. Mientras se toma el pedido no se pregunta nada.
Al tocar **Enviar**, si hay platos con menestra, sale una hoja: **¿Cuántos con
menestra de lenteja?** **Lo que no se marca va de frejol**, que es la de la
casa: si todas son de frejol, es Enviar y Enviar. Hay también **Todas de
lenteja**, de un toque.

**En la mesa se cuenta, no se señala.** El arroz con la menestra va en su plato
y la proteína en otro, y todo lo de la mesa sale junto: cualquier plato de
lenteja le sirve al que la pidió. Por eso a los platos de la mesa se les
pregunta un solo número —*4 platos en la mesa: 2 de lenteja*— y no cuál es
cuál. La tanda guarda la cuenta, `menestra: { frejol: 2, lenteja: 2 }`, y
ninguno de esos platos dice la suya.

**Lo que no es igual a los demás dice la suya**, en su propio renglón de la
misma hoja:

| Plato | Cómo se pregunta |
|---|---|
| De la mesa, con su arroz | En la cuenta de la mesa: cuántos, no cuál |
| Para llevar | Uno por uno: sale armado en su tarrina |
| Sin arroz | Uno por uno: su menestra sale sola, en otro plato |
| Porción de menestra, o de arroz y menestra | Una por una |
| Con patacones, o "sin menestra" | No se pregunta: no lleva |

Si de dos pollos para llevar uno es de lenteja, la fila se parte en dos y cada
tarrina sale con la suya. Si la del que se llevan la dicen al principio, se
pone en la hoja del plato —sale debajo de **Para llevar** al marcarlo— y la
pregunta la trae marcada. Al plato de la mesa la hoja no se la pide.

**No se puede saltar.** Sin pasar por esa hoja el pedido no sale, y las de frejol
quedan dichas por el mesero al confirmarla, no supuestas.

**Cuántas hacen falta no se escribe: se cuenta**, con la misma regla que el
arroz de la cocina — por la guarnición con la que el plato *sale*:

| Pedido | Menestras |
|---|---|
| 2 pollos y 1 costilla | 3 |
| 1 mixto de 3 carnes | 1 — es un plato, no tres carnes |
| Costilla con "solo patacones y ensalada" | 0 |
| Carne "sin menestra" | 0 |
| Apanados, camarones, pescados, hornada, espaguetis | 0 |
| Porción de menestra, o de arroz y menestra | 1 cada una |

**Lo que lee cada uno.** La cocina ve arriba, junto a los cubiertos, la cuenta
de la mesa: **Menestra · 2 de lenteja · 2 de frejol**. Si además hay algo para
llevar, ese renglón dice **Menestra en la mesa** y la del que se llevan va en su
plato (*Carne Asada 🥡 llevar · menestra de lenteja*): no se suman, para no
contar dos veces la misma lenteja. El que sirve ve lo mismo: la del que se
llevan en su plato y la cuenta de la mesa debajo de cada tanda. La parrilla no:
el asador saca la proteína igual. El mesero la ve en sus tandas enviadas y el
gerente en la pestaña Pedidos. La cuenta y la de cada plato viajan con la
tanda: a la cocina, al cambiar de mesa, al pasar a llevar.

**Corregir.** Mientras la tanda se puede cambiar entera (ver *Hasta cuándo se
puede corregir*), al guardar vuelve a salir la pregunta con lo que ya tenía: se
confirma de un toque o se cambia. Después, mientras siga en la parrilla, la
menestra se cambia igual, porque es un acompañante y al asador no le mueve nada:
la de la mesa con el renglón **Menestra de la mesa → Cambiar**, y la de un plato
para llevar en su propia hoja. Cuando la tanda ya salió, no se toca. Lo que se
agrega para cocinar sale como tanda nueva y se pregunta solo.

**Si otro celular se lleva un plato** mientras se escribía el pedido, la cuenta
se hizo contándolo y queda una de más. No se adivina cuál quitar: el aviso de lo
que no salió lo dice, y la cocina ve *1 de más — pregunta al mesero*.

**El pedido del comensal** puede traerla: en la hoja de cada plato escoge
*Lenteja* o deja *Frejol (la de la casa)*. Igual, al tocar *Aceptar y enviar*
sale la misma pregunta —sigue sin poder saltarse—, pero ya viene con lo que
marcó el cliente y lo dice: *"El cliente marcó en su celular 1 de lenteja"*. Se
confirma de un toque. A los platos de la mesa se les quita la suya al mandarlos,
porque va en la cuenta de la tanda: así no se cuenta dos veces. El que no lleva
menestra se sigue aceptando sin pregunta.

**Las tandas de antes** no traen el dato y no se les inventa: se ven como
siempre, y lo que ya venía en ellas no se vuelve a preguntar. Las dos formas que
hubo antes de esta —la cuenta de toda la tanda junta, con lo de llevar adentro,
y cada plato con la suya, también los de la mesa— se siguen leyendo como se
guardaron.

Las clases se declaran en `menu-data.js`, lista `MENESTRAS`. Un local que no
pregunta esto la deja vacía y no se le pide nada a nadie.

> No hace falta tocar las reglas de Firebase: la cuenta de la mesa va en el
> campo `menestra` de la comanda, que ya está en las reglas, y la de cada plato
> va dentro de los platos. Los dos los escriben solo el mesero, el asador y el
> gerente.

### Llamar al salón

La cocina y el asador no pueden salir de su sitio, así que gritaban. Ahora
tienen dos botones —**Mesero** y **Cubiertos**— y suena en el celular de quien
les toca.

**Van en la cabecera**, entre el título y el punto de la conexión. No en cada
tarjeta: ahí estarían solo cuando hay pedidos, y un tablero vacío es justo
cuando hace falta pedir cubiertos. Además quedan lejos del **ENTREGADO**, que
vive al fondo de cada tarjeta y es el único botón grande y lleno de la
pantalla — un dedo con prisa no los confunde.

El precio de tenerlos ahí es que la llamada **no dice de qué mesa es**. Se
acepta: un timbre en la cocina significa "ven a la cocina", que es lo que ya
quería decir el grito al que reemplaza.

**El botón tiene freno**, y vuelve solo. Después de tocarlo se queda cinco
segundos apagado contando atrás —*Llamado 3s*— y luego vuelve a decir *Mesero*.
Pasadas cuatro llamadas en un minuto se frena hasta que se libere una, y ahí lo
dice distinto: *Espera 34s*, apagado en vez de encendido. No es lo mismo "ya
avisé" que "deja de tocar y anda a buscarlo".

Sin eso, un cocinero apurado toca seis veces y al mesero le suenan seis alarmas
seguidas — y a la séptima ya no las mira. Un timbre que se abusa deja de ser un
timbre. El cupo es **por aparato y por botón**: llamar al mesero y pedir
cubiertos no se quitan turnos.

Y se redibuja **cada segundo**, que es lo que hace que vuelva solo. Sin eso se
quedaba en campana para siempre: la espera se acababa por reloj, pero nada
volvía a dibujar el botón hasta que llegara algo de la nube — y en una cocina
tranquila eso es nunca.

**Nadie tiene que apagar la llamada.** Se guarda cuándo se llamó y se da por
viva mientras sea reciente; al minuto y medio desaparece sola. Un aviso que hay que
apagar es un aviso que alguien se olvida de apagar, y el de al lado ya no sabe
si es de ahora o de hace media hora.

**No se encola.** Todo lo demás se guarda y se reintenta hasta que sale,
porque un pedido no se puede perder. Un timbre es al revés: si llega diez
minutos tarde, el mesero camina hasta la cocina y ya nadie se acuerda de para
qué lo llamaron. Si no sale ahora no sale, el botón no se queda encendido
mintiendo, y se le dice al que llamó — para que grite como toda la vida.

**El tono es distinto** al del pedido nuevo: el de la cocina es agudo y cae
(2600 → 1950 Hz); este es más grave y sube, en pares lentos, durante **cinco
segundos**. Si sonaran igual, el mesero miraría la pantalla creyendo que entró
un pedido.

#### Cuántas conexiones abre cada pantalla

El navegador solo permite unas **seis por sitio**. Cuando el sistema abría una
por rama no quedaba ninguna libre para *enviar*, y el pedido esperaba turno
hasta agotar el plazo — fue lo de "actualiza tres veces". Por eso se cuentan:

| Pantalla | Conexiones | Cuáles |
|---|---|---|
| Cocina · Parrilla | 2 | comandas, llamadas |
| Servir | 2 | comandas, llamadas |
| Comanda | 2 | comandas, llamadas |

Al agregar el timbre, la comanda **bajó** de 3 a 2: los agotados y el stock
dejaron de escucharse en vivo y pasaron a preguntarse cada seis segundos, de
un solo tirón (la rama `menu` trae los dos). Un plato agotado puede tardar
seis segundos en avisarse; un timbre que tarda seis segundos es un timbre que
el de la cocina cree que no funcionó, y lo toca otra vez.

`scripts/probar.js` cuenta las conexiones en cada cambio, para que esto no
vuelva a crecer sin que nadie se dé cuenta.

### Quién ve qué

| Pantalla | Ve |
|---|---|
| **Parrilla** | Solo proteínas. El término y el "para llevar". Nada de guarniciones: no cambian nada en la parrilla. |
| **Cocina** | El pedido entero, los cubiertos en grande, de qué es la menestra, cómo se sirve el plato y lo que se le quitó. Esta pantalla también la lee el que sirve. |
| **Comanda** | Todo, más la cuenta. |
| **Servir** | Todas las mesas, los cubiertos de cada una y el turno. No escribe en la nube; marca en azul y verde lo que ya entregó, y esa marca no sale de su celular. |

### La pantalla del que sirve

El que pone los cubiertos y lleva los platos se había quedado fuera: la
pantalla de la cocina le queda a tres metros y es un celular, no se lee.

Su pantalla es la única que **no manda un solo dato a la nube** — lleva las
manos ocupadas y el pedido no es suyo. Ve todas las mesas, los cubiertos de
cada una, y un **turno** en la esquina: el orden en que se fueron ocupando.

Ese turno reemplaza a marcar los cubiertos uno por uno. Si va por el ⑧, del
① al ⑦ ya están puestos, sin decírselo al sistema. Y **no se renumera**
cuando una mesa se va: si la ① paga, la ② sigue siendo la ②. Renumerar le
haría perder la referencia a mitad del servicio.

Vuelve a ① cuando el local se queda vacío, para que cada noche empiece en
uno. Tocar una mesa muestra lo que pidió, solo para mirar.

Debajo de la rejilla van los **pedidos para llevar**, en azul para que no
se confundan con las mesas. No tienen mesa y por eso no caben arriba, pero
también llevan cubiertos y aderezos: antes se los encontraba de sorpresa.
Van en la **misma fila de turnos** que las mesas — es el mismo trabajo y
el mismo viaje a la gaveta — y así dejan de faltar números: cuando una
funda se llevaba el ②, en la rejilla se veía el ① y el ③ sin nada en medio.

De ellos se muestran **platos y no cubiertos**: en una funda todo va
marcado para llevar, y los cubiertos por definición dejan fuera lo que no
se sienta a comer, así que siempre dirían cero.

Las bebidas no le llegan a ninguna estación: las sirve el mesero directo.

#### Lo que ya entregó: azul y verde

El turno dice por dónde va, pero no aguanta una interrupción. Con seis
mesas seguidas se acuerda; con una llamada a la cocina en medio, no.

**Manteniendo una mesa apretada medio segundo** cambia de color:

| Color | Quiere decir |
|---|---|
| amarillo | todavía no le ha llevado nada |
| **azul** | ya tiene los cubiertos y los aderezos puestos |
| **verde** | ya tiene además los platos: con esa mesa terminó |

Otro medio segundo la deshace y vuelve a amarillo, porque marcar la mesa
de al lado pasa. Arriba va una línea con **cuántas van servidas**: con once
cuadros en pantalla, contar los verdes de un vistazo sale mal.

Medio segundo y no un toque: el toque corto ya abría el pedido de la mesa
y no se le podía quitar. El celular **vibra** al agarrar, para saberlo sin
mirar mientras camina con la bandeja.

**Una mesa verde a la que le llega otra tanda baja sola a azul.** Los
cubiertos ya están puestos y eso no se repite, pero los platos nuevos
siguen en la cocina, y una mesa que dice "servida" con comida esperando es
justo la que se queda olvidada. Una bebida no la baja: el que sirve no
lleva bebidas, y estaría dando falsas alarmas toda la noche.

**El color no sale de ese celular.** Es una libreta suya, no un estado del
pedido: no viaja a la nube, no lo ve el mesero y no lo ve el panel. Y está
bien que sea así — cobrar porque otra pantalla dice "verde" es cobrar de
oído, y el único que sabe si esos platos están en la mesa es el que los
llevó. Por lo mismo, la cuenta del que sirve sigue sin permiso para
escribir nada en Firebase.

Se borra solo: **cuando el mesero cobra**, esa sesión se cierra, la mesa
queda libre y su color se va con ella. La marca se guarda por sesión y no
por número de mesa, así que la gente que se siente después en la 7 no
hereda el verde de los anteriores.

Solo aparece en la cuenta del que sirve. Quien entre a mirar esta
pantalla ve las mesas como siempre.

### Quién puede tocar qué

Cada celular entra con su propia cuenta, y cada cuenta manda en **una**
pantalla. Las otras las puede mirar — saber si la carne ya salió le sirve
a todos — pero no tocarlas. Dos manos sobre el mismo botón es como se
pierde un plato.

| Cuenta | Comanda | Parrilla | Cocina | Panel |
|---|---|---|---|---|
| **Gerente** | manda | manda | manda | manda |
| **Mesero** | manda | mira | mira | — |
| **Asador** | **anota** | manda | mira | — |
| **Cocina** | — | mira | manda | — |

**Anota** quiere decir que el asador toma pedidos igual que el mesero
—mesa o para llevar, con el mismo flujo y la misma pantalla— pero **no
cobra**: no le aparece el botón, no cierra mesas y la nube le niega
escribir en los cobros. A veces le llegan pedidos directos y no tiene por
qué ir a buscar a nadie; el dinero se queda donde estaba.

Cuando una cuenta solo mira, la pantalla se abre con una franja azul
arriba y las tarjetas salen **sin botón**. No hay nada roto: es la
pantalla de otro.

Esto no se sostiene en el navegador, donde cualquiera podría editarlo.
Cada pantalla manda a la nube **solo su campo** — el asador únicamente
`sacado`, la cocina únicamente `estado` — y las reglas de Firebase lo
comprueban del lado del servidor. Los detalles están en
[FIREBASE.md](FIREBASE.md) y las cuentas de este local en `CUENTAS.md`.

### Pedidos para llevar

Cada uno es **su propia cuenta**, y lo que la distingue es el nombre de
quien va a recoger: `Carlos`, `Uber`, `Luis`. Antes todos compartían la
mesa 0, así que el de Carlos y el de Uber caían en el mismo saco y no
había forma de cobrar uno sin el otro.

El botón de enviar **no dice Enviar hasta que hay nombre**. Un pedido para
llevar sin nombre es una funda sin dueño.

**Lo que se agrega va a la cuenta que está en pantalla.** El nombre que se
teclea vale solo para el pedido nuevo que se está armando, y el campo sale
vacío cada vez. Antes se quedaba con lo último escrito: se anotaba el de
Carlos, luego el de Uber, se volvía al de Carlos a sumarle una cola — y la
cola salía a nombre de Uber, en su cuenta.

El nombre no reemplaza al código: `LL · 2PO` sigue siendo el código, y el
nombre va al lado, en grande, en la parrilla y en la cocina. Los que
siguen sin cobrar se ven en la pantalla de mesas, debajo del botón, como
si fueran mesas — porque para el mesero son exactamente eso.

### La tarrina se cobra sola

Lo que se llevan va en tarrina, y la tarrina cuesta **$0.25**. Se agrega
sola, una por unidad, en el pollo asado, la carne asada y los juniors. El
mesero no saca cuentas y el total se ve mientras todavía se está armando
el pedido.

No es un recargo escondido: la tarrina es un plato más de la carta
interna, así que sale con su nombre en la cuenta y el gerente le cambia
el precio desde el panel el día que suban.

### Hasta cuándo se puede corregir

El pedido le aparece al asador **en cuanto el mesero toca Enviar**. Corregirlo es
otra cosa, y depende de esto, en este orden:

| Cómo está la tanda | Qué se le puede cambiar | Qué dice la pantalla |
|---|---|---|
| Lleva menos de **3 minutos** enviada | Todo: era chuleta, no pollo | *Editable completo – quedan 2:53* |
| Va de la posición **5** en adelante en la cola | Todo, aunque hayan pasado los 3 minutos | *Editable completo – posición 5 en cola* |
| Va entre las **4 primeras** | Solo los acompañantes: la menestra, "sin arroz", "solo patacones y ensalada" | *Solo acompañantes – en preparación* |
| El asador ya la sacó, o la cocina la entregó | De los platos, nada | *Solo bebidas y porciones – ya salió de la parrilla* |

**Las bebidas y las porciones** —lo que no se cocina— se agregan y se cambian
hasta que se paga, esté como esté la tanda. Las porciones de proteína no: cuentan
como proteína. El término de la carne, las carnes del mixto y "para llevar" se
bloquean junto con la proteína, porque también le cambian el trabajo al asador.

**La cola es una sola para todo el local**, no una por mesa: las tandas que el
asador tiene por sacar, en el orden en que llegaron, con los mismos números que
él ve en su pantalla. Una tanda sale de la cola cuando él mantiene **Ya lo
saqué**, cuando la cocina la entrega o cuando se anula, y las de atrás suben un
puesto. La que pasa de la quinta posición a la cuarta **se bloquea sola**, aunque
el mesero la tenga abierta corrigiéndola: la pantalla se lo dice y le devuelve
los platos a como estaban. Un pedido sin nada de parrilla no ocupa puesto: tiene
los 3 minutos y después, solo acompañantes.

**Quien decide es la nube, no el celular.** La hora es la del servidor, así que da
igual que un teléfono esté atrasado. Y la posición se vuelve a comprobar en el
instante de guardar: si justo salió una tanda y esta pasó a la cuarta, el cambio
de proteína se rechaza, aunque alguien se salte la pantalla. Por eso corregir
platos necesita señal. Sin ella no se guarda, se dice, y lo escrito se queda ahí
para volver a intentarlo.

**La etiqueta EDITADO.** Lo que se cambia después de los 3 minutos sale marcado en
la parrilla y en la cocina, en la tarjeta y en el plato, con lo que era y lo que
es ahora: `EDITADO 07:30 p. m. Chuleta → Pollo Asado`. Dentro de los 3 minutos no
lleva etiqueta. Todo queda guardado en la comanda —cuándo, quién y qué cambió—,
así que no se pierde al recargar.

**Los dos números se cambian en un solo sitio**: `minutosCambioTotal` y
`colaProtegida`, en `js/menu-data.js`. Las reglas de Firebase no pueden leer ese
archivo y los llevan dentro, así que después de cambiarlos hay que ponerlos ahí y
publicar las reglas:

```bash
node scripts/poner-limites.js
```

Si se olvida, `scripts/probar.js` falla y lo dice.

**Anular** se puede hasta que alguien la haya tocado. Si el asador ya
marcó "Ya lo saqué" o la cocina ya marcó ENTREGADO, no se anula y en el
lugar del botón se lee con quién hay que hablar.

**Anular lo único que tenía una cuenta la cierra.** Un pedido para llevar
al que se le anula todo sale de la lista, y una mesa queda libre. Antes no:
la cocina dejaba de verlo, pero la cuenta seguía abierta — y una cuenta solo
se cerraba al cobrar. Sin nada que cobrar no había botón que la cerrara, así
que el nombre se quedaba ahí con `$0.00` hasta vaciar el servicio entero.

Mientras le quede una tanda viva, la cuenta no se toca: con dos pedidos al
mismo nombre, anular uno deja el otro. Y no se borra nada — la cuenta queda
cerrada con su hora y la tanda anulada con su motivo. Lo mismo vale si se
cobró una parte y se anula, o se quita de la tanda, justo lo que faltaba por
pagar: ya no debe nada.

Vale también desde el panel. Si el gerente anula un pedido recién entrado
antes de que a su pantalla le lleguen las mesas —llegan cada seis segundos—,
la cuenta se cierra en cuanto llegan.

### Cambiar de mesa

Los clientes se pasan de la 5 a la 2 y se mueve la cuenta entera:
tandas, cobros y lo que falta. Los códigos se rehacen (`M5b` pasa a ser
`M2b`), porque un papel que dice M5 encima de la mesa 2 es peor que no
tener papel. Solo se ofrecen las mesas libres.

### Quién borra qué

| Toca | Pasa |
|---|---|
| **Asador: "Ya lo saqué"** | Hay que **mantener apretado un segundo**, con una barra que avanza. Limpia **solo su** tarjeta, y queda plegada abajo por si preguntan. La cocina todavía tiene que emplatar y servir. |
| **Cocina: marca cada plato** | Cada unidad es una casilla. `4 Chuletas` son cuatro renglones, no "4x Chuleta". |
| **Cocina: ENTREGADO** | **No se enciende hasta que todo esté marcado.** Después, el plato salió: desaparece de **las dos** pantallas y queda plegado abajo. |

Los dos gestos que cierran un pedido cuestan trabajo a propósito. Un
toque suelto en una pantalla con las manos ocupadas sacaba carne que
seguía en el fuego, y un solo toque para entregar hacía que se olvidara
la cuarta chuleta. La pantalla ya no deja cerrar lo que no está hecho.

### El orden se ve, no se deduce

Cada tarjeta lleva su **puesto en la fila** en un círculo grande: 1, 2,
3. El primero va marcado **EMPIEZA POR ESTE** y, en tablet o PC, ocupa el
ancho entero mientras el resto va en rejilla. Ordenar por hora no
alcanzaba: con cuatro tarjetas iguales una al lado de otra había que
comparar relojes.

Cada pantalla solo atenúa lo que ella misma resolvió: que el asador saque
la carne no apaga nada en la cocina, donde el plato todavía está por
emplatar. Y un toque de más se deshace: en lo plegado, el botón dice
**Devolver** y el pedido vuelve al tablero.

### Lo que el asador tiene que sacar

Barra fija arriba en la **parrilla**, pegada a la cabecera: **lo que está
pedido y todavía no ha salido**, por plato y con las carnes del mixto.

    🔥 POR SACAR   3 Chuleta   3 Mixto 2 Prot. Especial   2 Pollo Asado
                               Costilla + Pollo Asado

Es el hermano del contador de arroz de la cocina, y nació igual: el asador lo
vio funcionando y pidió el suyo. Le sirve para dos cosas que dijo con esas
palabras — repartir la parrilla sabiendo lo que viene, y poder avisarle al
gerente de lo que se está acabando para que lo ponga en **Lo que hay hoy**.
Una noche se vendieron cinco chuletas cuando quedaban cuatro, porque contar
la nevera al empezar es difícil y el aviso llegó tarde.

**Por plato y no por proteína suelta**, que es como lo pidió. Un mixto de
pollo y carne no son "un pollo y una carne" tiradas en la parrilla: es un
plato que sale junto. Cada mixto con carnes distintas es un renglón propio, y
dos mixtos iguales son uno con un 2 — da igual el orden en que el mesero
escogió las carnes.

**Lo que no separa es el término ni el "para llevar".** Una chuleta a punto y
otra bien cocida son dos chuletas que sacar de la nevera; el detalle fino
sigue en la tarjeta, que es donde se cocina.

**Pendiente, no lo de toda la noche.** Baja en cuanto él marca la comanda como
sacada, y desaparece cuando no queda nada. Un número que no baja al trabajar
deja de mirarse a la media hora.

**Se pliega de un toque**, y plegada sigue diciendo cuántos platos hay por
sacar — una barra que al cerrarse no deja nada obliga a abrirla para saber si
valía la pena abrirla. Abierta o cerrada se recuerda en ese celular y no viaja
a la nube: es cómo mira uno su pantalla, no un dato del local. Y no se abre
sola: el tablero se repinta en cada comanda que entra, y si eso la reabriera,
plegarla no serviría de nada justo en la noche en que se pliega.

La secuencia manda: la barra no tapa ninguna tarjeta y, si creciera mucho, se
queda con su alto y rueda por dentro en vez de empujar los pedidos fuera de la
pantalla.

### Cosas que se calculan solas

- **Los cubiertos.** Son los platos que se sientan a comer. Si alguien pide dos
  pollos y uno es para llevar, es **un** cubierto.
- **La mesa se abre y se cierra sola.** Se abre con la primera tanda y se libera
  cuando el saldo llega a cero.
- **El "para llevar" se atrasa.** En la parrilla, un pedido que es solo para
  llevar baja a una sección aparte, para que salga caliente cuando el de la
  mesa ya está comiendo.

### Tomar el pedido

Se escribe, no se toca: `3p 2c` son 3 pollos y 2 carnes. Rayar eso en el
cuaderno y teclearlo cuestan lo mismo — pero teclearlo ya llegó al asador y a
la cocina. Los atajos de cada plato están en `menu-data.js`, campo `atajo`.

Tocar botones también funciona, pero es el camino lento.

### Cobrar

Siempre por lo que comió cada uno, nunca en partes iguales. Se tocan los platos
de esa persona, se cobra en efectivo o transferencia, y lo que falta se queda
abierto en la mesa.

**Un cobro no se anota dos veces.** Lo que se va a cobrar se marca en una
pantalla, y la pantalla no se entera sola de que otro celular cobró lo mismo.
Al tocar Efectivo se vuelve a mirar: la cuenta tiene que seguir abierta y cada
renglón tiene que seguir por cobrar. Si no, no se anota nada y se dice — *Esa
cuenta ya estaba cobrada* — en vez de "cobrado". Con un pedido para llevar
esto no se comprobaba, y se le anotaba otro cobro encima.

**Lo recién cobrado no lo deshace una respuesta atrasada.** Las mesas y los
cobros se preguntan a la nube cada seis segundos, y lo que contesta es una
foto de cuando se preguntó. Si se cobraba justo después, esa foto llegaba
diciendo "la mesa está abierta" y se le creía: la mesa volvía a salir ocupada
unos segundos, con `$0.00` o con todo por cobrar otra vez. Ahora, en lo que
este celular cambió después de preguntar, manda este celular; la ronda
siguiente ya lo trae al día.

### Dos celulares sobre la misma cuenta

Pasa: el mesero cobra la mesa entera y el asador, que todavía no se ha
enterado, le agrega una cola. La cola llegaba a la cocina colgada de una
cuenta cerrada — no salía en las mesas, no estaba en ninguna cuenta y no la
cobraba nadie.

**El que cierra una cuenta apunta con qué tandas la cerró.** Si después le
llega una que no estaba, es que alguien siguió pidiendo: la cuenta se vuelve
a abrir, con lo ya cobrado como cobrado y lo nuevo por cobrar. No se mira la
hora —los relojes de dos celulares no marcan lo mismo— sino qué tandas
conocía quien cerró.

Y al revés: lo que se manda desde una pantalla que tiene abierta una cuenta
ya cerrada no se cuelga de ella. Abre una nueva, en la misma mesa o al mismo
nombre. Corregir una tanda cuya cuenta ya se cobró tampoco entra: se avisa y
no se escribe nada.

Lo que **no** se puede evitar desde el celular: que dos personas cobren lo
mismo en los mismos segundos, cada una en su pantalla, antes de que ninguna
sepa de la otra. Eso pediría que el cobro lo decidiera la nube.

Las bebidas que no están en la lista (las de la tienda de al lado) se agregan
con **"Otra bebida"**. Como el precio sale de preguntar el costo en la tienda y
subirle 25 o 50 centavos, se escribe lo que costó y el precio de venta sale
solo. Queda guardada, así que la segunda vez ya es un toque.

---

## El flujo del comensal

1. Al entrar ve **los tres pasos**: elige tus platos, toca *Enviar*, muéstrale
   el código al mesero. Si no es hora de pedir, ahí mismo dice desde cuándo.
2. Arma su pedido, **cada plato a su gusto**: sin arroz, solo con patacones y
   ensalada, el término, las carnes del mixto, la menestra, este para llevar.
   El botón de cada plato dice cuántos lleva y deja quitarlo ahí mismo.
3. Antes de enviar, el menú le sugiere algo de tomar si no lo ha pedido, y
   acompañantes que su plato **no** trae (**esto sube el ticket**).
4. Toca *Enviar* y **una sola pregunta**: en qué mesa está. Debajo, *Es para
   llevar*, que dice cuánto suma la tarrina antes de tocarlo.
5. Le sale un **código QR**: *"Falta un paso: muéstrale este código al
   mesero"*. Mientras nadie lo escanea, lo puede **cambiar**.
6. El mesero lo **escanea** desde la comanda, ve el pedido con lo que eligió,
   confirma la mesa y lo acepta o lo rechaza. Recién ahí sale a la parrilla y
   a la cocina.
7. El cliente ve en su pantalla si se aceptó —y lo que no había, si faltó
   algo—. Desde ese momento **pide más de un solo toque** (*Enviar a la mesa
   4*), llama al mesero o pide la cuenta sin volver a enseñar ningún código.

### Siempre se puede pedir otra vez

*"Cuando el pedido está tomado y quiere pedir de nuevo, ya no deja."* Había
varias formas de quedarse atascado, y todas terminaban igual: el cliente
guardaba el celular y llamaba al mesero.

| Lo que pasaba | Ahora |
|---|---|
| Se vaciaba el servicio con un pedido esperando: el celular lo daba por pendiente para siempre, y todo lo que quisiera sumar rebotaba | Se da cuenta solo, lo suelta y lo nuevo sale con lo de antes. Si no está pidiendo nada, la barra dice *"Tu pedido ya no está en el sistema"* y ofrece volver a enviarlo |
| El mesero se lo tomaba de palabra: el celular no se enteraba y lo siguiente salía **con lo de antes otra vez** | *El mesero ya me lo anotó* lo quita. Y antes de enviar se ve lo que ya va: *"Ya pedido: 1 Chuleta"* |
| La cuenta se cobraba y el celular seguía creyéndose en la mesa | *"Tu cuenta anterior ya se cerró. Dinos dónde estás ahora"*, con lo que eligió intacto |
| Un celular con el reloj media hora adelantado: todo salía "vencido" al momento | Cuenta el tiempo desde que lo mandó, con su propio reloj |
| El aviso de por qué no salió iba **detrás** de la ventana abierta | Va por encima de todo, y se quita con un toque |
| Decía *"Tu pedido fue enviado"* cuando todavía no lo había visto nadie | *"Falta un paso"*, hasta que el mesero lo escanea |

**Una sola barra, abajo, y siempre dice lo que sigue:** *Falta mostrarle el
código al mesero* (en amarillo: le toca a él), *Le llegó al mesero, falta que lo
acepte*, *El mesero todavía no lo acepta. Toca y llámalo* a los cuatro minutos,
*Aceptado hace 5 min*. Antes había una pastilla arriba —encima de las
categorías— y otra barra abajo, y a veces decían cosas distintas.

### Cada plato a su gusto

Antes, en la carta solo se podía escribir una nota para todo el pedido. "La
de la niña sin ensalada" no tenía dónde ir, el mixto llegaba al asador **sin
saber qué carnes llevaba** —el mesero no tenía cómo escogerlas al aceptar— y
la cocina recibía "sin arroz" como texto suelto, si es que el cliente lo
escribía.

Ahora cada plato tiene su hoja, con **lo mismo que puede marcar el mesero en
la suya, ni más ni menos**: los acompañantes que se le pueden quitar, las
formas de servir de `CAMBIOS`, el término si el plato lo admite, las carnes
del mixto —obligatorias: sin escogerlas no se agrega—, la menestra si el plato
sale con ella, y *Este plato es para llevar*. Se cambia **un plato a la vez**,
como en la comanda: si el renglón tiene tres carnes, cambiar una la separa, y
si se cierra sin tocar nada, vuelve con las otras. El precio no cambia, y la
hoja lo dice.

**Una sola regla para los dos lados.** `Servicio.eleccionValida` decide qué
admite cada plato. La usa la carta para saber qué ofrecer, y la comanda para
**limpiar lo que llega del celular del cliente**, que se puede cambiar a mano:
lo que el plato no admite se cae, el nombre y el precio salen de la carta, y
lo que no se anuncia —la tarrina— no se pide desde el celular. A
la cocina le llega exactamente como si lo hubiera escrito el mesero, y el
contador de arroz, las menestras y los cubiertos lo cuentan igual.

**Un mixto al que le falta carne** —un carrito guardado de antes, o una carne
que se acabó mientras tanto— no se puede aceptar a ciegas: la revisión del
mesero le pone las carnes para escoger ahí mismo, y *Aceptar* no se enciende
hasta que estén.

### Lo que se le dice al comensal es verdad

- **La tarrina se ve.** Lo que se lleva va en tarrina y la comanda la cobra
  sola. Antes la carta enseñaba $7.00 y se cobraban $7.50. Ahora sale con su
  nombre en el pedido, y *Para llevar* dice cuánto suma antes de tocarlo.
- **No más de lo que queda.** La carta decía *Quedan 3* y dejaba agregar cinco.
  Ahora no deja pasar del número que publica el mesero, contando también las
  carnes de los mixtos, y lo dice: *"Solo quedan 3 de pollo hoy, y ya están en
  tu pedido"*.
- **Lo que no había.** Al aceptar, la comanda vuelve a preguntar a la nube si
  queda de todo, como al enviar un pedido escrito a mano, y recorta. Al
  cliente le sale *"No había: 1 Costilla. Eso no se te cobra; el resto ya va a
  la cocina"*, con el total de lo aceptado. Antes le salía "aceptado" a secas.
- **La barra de abajo no inventa.** Contaba una película —*"estamos poniendo tu
  proteína al fuego ahora mismo"*— a los ocho minutos, pasara lo que pasara.
  Esta pantalla no ve la cocina. Ahora dice cuándo se aceptó y cuánto **suelen**
  tardar esos platos (el campo `minutos`), y si pasa de eso, que puede llamar
  al mesero. Veinte minutos después deja de preguntar: ya comió.
- **Lo pedido desde este celular** no se llama "tu cuenta": la cuenta de la
  mesa la lleva el mesero y puede tener lo que pidieron otros.

### Cambiar el pedido antes de que lo escaneen

Mandar un segundo pedido **borraba el primero** de ese celular: el código que
esperaba desaparecía de la pantalla y quedaba en la nube sin que nadie pudiera
enseñarlo. Ahora, con un pedido esperando:

- **Enviar todo junto** — lo nuevo se junta con lo que esperaba en un código
  nuevo, y el viejo se retira **en la misma escritura**. Nunca hay dos
  versiones del mismo pedido delante del mesero. Lo que ya iba se ve arriba, en
  el mismo pedido, y el total es el de las dos cosas.
- **Cambiar mi pedido** — se retira primero, para que el mesero no acepte la
  versión vieja mientras se cambia, y lo que tenía vuelve al carrito.
- **El mesero ya me lo anotó** — se lo dijo de palabra: se quita del celular
  para que la cocina no lo haga dos veces.

Si el mesero se adelantó y ya lo aceptó, no se toca: se le dice al cliente y
lo nuevo sale aparte, sin repetir lo que ya va a la cocina. El mesero que
escanea un código retirado lee *"El cliente cambió o retiró este pedido"*.

### Pedir más sin volver a escanear

El mesero ya escaneó una vez, parado delante de esa mesa. Con ese primer
pedido, el celular del comensal dejó apuntada **una llave propia**, y en cuanto
el mesero lo acepta, esa llave es **el pase de la mesa**: lo que ese celular
pida después le aparece solo al mesero, arriba de todo en la comanda, en
**Desde las mesas**, con su mesa, y le suena. Si está en otra pantalla, le sale
un cartel. Lo abre, ve *"Se suma a su cuenta"* sin escoger mesa, y lo acepta de
un toque.

**La llave no es el código del QR.** El QR se enseña en la pantalla y lo puede
escanear cualquiera que esté cerca; si sirviera de pase, el de la mesa de al
lado podría pedir —y llamar al mesero— a nombre de otra mesa. La llave no sale
nunca en pantalla: vive en ese celular. Por lo mismo, el pedido de más no se
enseña como QR: al mesero le llega solo. Lo señaló la revisión de Codex, y las
reglas lo comprueban.

**Lo que no cambió, a propósito:** nada va a la cocina sin que alguien del
local lo acepte, el precio lo sigue poniendo la carta y lo que se acabó se
sigue recortando. Mandarlo directo a la cocina habría obligado a dejar que un
celular sin cuenta escriba comandas —con sus precios y su stock—, y eso no se
hace. Lo único que se ahorra es la caminata a escanear.

**El pase sigue a la cuenta, no a la mesa.** Al aceptar el primer pedido, el
mesero apunta en él su cuenta. Si la gente se cambia de mesa, lo que piden
llega a la mesa nueva; y a los que se sienten después en la misma mesa no se
les cuelga nada de los anteriores.

Las reglas de Firebase lo cumplen en el servidor: la llave solo se crea junto
con un pedido nuevo, y su pedido tiene que estar aceptado, ser de las últimas
seis horas y **su cuenta seguir abierta**. Cobrada la mesa, ese celular ya no
pide —ni desde su casa— y se le dice que pida como siempre, con su QR. Un
pedido esperando por celular a la vez, siempre con su aviso al mesero, y la
hora de pedir de siempre. El celular olvida la mesa solo, o cuando el cliente
toca *Ya no estoy en esta mesa*.

**Lo que queda como antes, y se sabe:** cualquiera puede crear pedidos con QR
en la hora de pedir —sin enseñárselos a nadie no llegan a ninguna pantalla, y
entran como mucho cien cada diez minutos—, y quien tenga a la vista el QR de un
pedido que **todavía espera** puede retirarlo. Lo primero se lo lleva vaciar el
servicio cada noche. Lo segundo se ve en el celular del cliente en segundos, y
vuelve a enviarlo.

### Llamar al mesero y pedir la cuenta

Con la llave, la barra de abajo abre **Mi mesa**: *Llamar al mesero*, *Pedir la
cuenta*, lo pedido desde ese celular con su total, y *Pedir algo más*. Al
mesero le sale *"Mesa 6 pide la cuenta"* en la misma lista, sonando, con un
botón **Voy**. Al tocarlo, el cliente lee *"El mesero ya vio…"*: sabe que no lo
dejaron colgado.

Una llamada por minuto por celular, y se apaga sola a los tres minutos, como
las de la cocina. **"Voy" no borra la llamada**: apunta a cuál respondió. Un
borrado que sale tarde con la red del local podría llevarse una llamada nueva
que entró justo detrás. La cuenta se puede pedir aunque ya haya pasado la hora
de pedir; lo que no se puede es pedirla de una mesa ya cobrada.

### Por qué un QR y no la bandeja de antes

Antes el pedido le llegaba solo al mesero, a una bandeja. Tenía un agujero: el
que guardaba la dirección del menú podía mandar pedidos **desde su casa**, y
escoger la mesa que quisiera. No llegaban a la cocina sin que el mesero los
confirmara, pero le llenaban la pantalla, y uno falso se confirmaba sin darse
cuenta.

**Ahora el pedido no le llega solo a nadie.** Se guarda en la nube bajo un
código al azar —128 bits, imposible de adivinar— y solo lo ve quien escanea ese
QR, es decir, el mesero parado delante del cliente. El que pida desde su casa
no tiene a quién enseñárselo.

- **La mesa la pone el mesero**, que la está viendo. La que marcó el cliente
  sale preseleccionada, pero cambiar el número en la dirección no le sirve a
  nadie.
- **El precio lo pone la carta**, no el celular del cliente. Lo que se acabó
  no sale y se le dice al mesero, para que se lo diga a la mesa.
- **Las reglas de Firebase hacen cumplir, del lado del servidor**, que el
  código caduque a la media hora, que solo el mesero, el asador o el gerente
  lo acepten, que se acepte o rechace **una sola vez**, y que se pida dentro
  del horario.
- **Sin respuesta de la nube no se da por aceptado.** El pedido sigue ahí y se
  vuelve a tocar Aceptar: así no hay pedidos dobles.

**Escanear.** En la comanda hay un botón amarillo, *Escanear el pedido de un
cliente*, que abre la cámara. Si un celular no puede leerlo desde ahí, sirve
la cámara normal del teléfono: el QR es un enlace que abre la comanda con ese
pedido.

La bandeja de antes ya **no acepta pedidos de quien no tiene cuenta**: las
reglas se lo niegan, aunque alguien tenga guardada la página vieja.

Si el restaurante configura un número de WhatsApp en `menu-data.js`,
además aparece un botón para enviar el pedido ya escrito.

## A domicilio

El cliente pregunta por WhatsApp si hay comida. El gerente, en el panel,
pestaña **Domicilio**, le crea un enlace y se lo manda:

- **Para quién**, solo para reconocerlo en la lista.
- **Cuánto vale**: 1 hora, 3 horas, hasta el cierre de hoy o 24 horas.
- **Cuántos pedidos admite**: 1, 2, 3, 5 o 10.

Con el enlace, el cliente ve la carta con un aviso arriba —*Estás haciendo un
pedido a domicilio*—, arma su pedido y pone su nombre, su teléfono y su
dirección: **su ubicación de Google Maps, su dirección escrita, o las dos**.
Hay un botón *Usar mi ubicación de ahora* para quien no sabe copiar un enlace.

El pedido le aparece al mesero en una sección propia, **A domicilio por
aceptar**, con la dirección, el teléfono (se toca para llamar) y el botón de
Google Maps. No va a la cocina hasta que se acepta. Aceptado, sale para llevar
—con sus tarrinas— a nombre de *Domicilio · Luis*, y queda en la sección de
aceptados para el que lo lleva.

**Lo que cumplen las reglas en el servidor**, no la página:

- el enlace tiene que existir, estar activo y no haber vencido;
- cada pedido suma uno al cupo **en la misma escritura**, y el cupo no pasa
  del límite: dos pedidos a la vez no se cuelan los dos;
- entre un pedido y otro del mismo enlace pasan 20 segundos;
- el mismo pedido mandado dos veces entra una;
- cambiarle una letra al enlace no lleva a ningún otro: los códigos no se
  pueden adivinar.

En el panel se ve cada enlace con su estado —activo, vencido, desactivado o ya
usado— y cuántos pedidos recibió. Se puede **desactivar** cuando se quiera.

**Los datos del cliente no se quedan.** Vaciar el servicio borra los pedidos a
domicilio y los pedidos con QR sin escanear: lo aceptado ya es una comanda, y
la dirección y el teléfono de alguien no tienen por qué guardarse de una noche
a otra. Los enlaces sí se quedan: caducan solos.

---

## Límite importante que hay que saber

**El sistema de comandas necesita Firebase.** Sin él, cada celular trabajaría
con su propia copia y la cocina nunca vería lo que escribe el mesero — que es
justamente el problema que este sistema resuelve. Los pasos están en
[FIREBASE.md](FIREBASE.md) y es gratis en este volumen.

El menú del comensal sí sigue funcionando sin Firebase, como antes.

### Si se cae el internet a mitad del servicio

Nada se para. Cada celular guarda lo suyo y lo reenvía solo cuando vuelve la
señal. Pero como eso puede tardar, el sistema lo dice sin rodeos:

- Arriba a la derecha aparece en rojo **"N sin enviar"**, parpadeando
- El aviso al mandar una comanda empieza en **"enviando…"** y termina en
  **"enviado"** o en **"anotado — SIN RED, la cocina todavía no lo ve"**
- Si a los 8 segundos sigue sin salir, sale un **cartel que no se va solo**,
  con sonido y vibración cada 15 segundos (ver abajo)

Nunca dice "enviado" cuando no salió. Si el rojo no se apaga, hay que ir a
decirlo a mano o sacar el cuaderno.

### Que ningún pedido se pierda en silencio

Un pedido puede quedarse en tres sitios antes de llegar a la parrilla. Los tres
se dicen en el celular del mesero, y el cartel no se quita hasta que se
arregle o el mesero toque **"Ya avisé de palabra"**:

| Dónde se quedó | Qué dice | Cuándo |
|---|---|---|
| Escrito y nunca enviado | *"Mesa 4: NO enviaste el pedido"* | al minuto de haber salido de la mesa |
| En el celular del mesero | *"M4 · 1PO TODAVÍA NO LLEGA a la cocina"* | a los 8 segundos |
| En la nube, y nadie lo vio | *"M7 · 1CO no lo han visto en la parrilla"* | a los 40 segundos |

- **"✓ parrilla ✓ cocina"** en la tanda es que esa pantalla la tiene delante.
  Lo contesta ella sola, sin que nadie toque nada, y solo si está encendida y
  con su propia cuenta. Solo se le reclama a la que ya contestó algo esa
  noche: si hoy no hay nadie en la cocina, no se queja por cada pedido.
- **Volver a las mesas sin tocar Enviar ya no borra lo escrito.** Queda
  guardado dos horas, la mesa lo marca con *"sin enviar"*, y al abrirla está
  ahí para mandarlo o borrarlo.
- **Un canal muerto se nota.** Si el wifi se corta a medias, la parrilla se
  quedaba con su punto verde y sin recibir nada. La nube dice "sigo aquí"
  cada 30 segundos; a los 45 sin oírla, la pantalla se reconecta sola y le
  llega todo lo que faltaba.
- **Con el celular lleno** el pedido no cabía en la cola y la pantalla decía
  "enviado". Ahora se queda en la memoria hasta que sale.

Lo que **no** puede hacer: sonar en un celular apagado, bloqueado o con la
página cerrada. Mientras falte algo por salir la pantalla no se apaga sola, y
si se intenta cerrar la página, el navegador pregunta antes.

> **Una pantalla por aparato.** El navegador deja seis conexiones a la vez con
> la nube, contando todas las pestañas, y cada pantalla usa dos o tres. Con
> tres abiertas en la misma computadora los pedidos no salían hasta cerrar una.
> Ahora salen, pero tardan entre 5 y 9 segundos en vez de menos de uno.

Dos cosas que pasaban justo con la red floja, y ya no:

- **Un pedido que sí llegó no sale como rechazado.** Las reglas dejan al
  mesero crear una comanda, no reescribirla. Si el pedido llegaba y la
  respuesta se perdía por el camino, el reintento rebotaba —ya existe— y
  salía el aviso de *"la nube rechaza: la cocina nunca lo vio, hay que volver
  a anotarlo"*, de un pedido que la cocina tenía delante. Antes de apartar
  algo se pregunta si ya está allá.
- **Una cola larga no pierde nada.** Lo que se junta tras un rato sin señal
  puede tardar más de 40 segundos en salir. Eso se tomaba por una vuelta
  colgada y arrancaba otra encima: las dos mandaban lo mismo, y una quitaba
  de la cola algo que la otra todavía no había conseguido mandar.

---

## El panel del gerente

Se entra en `panel.html` con la cuenta del dueño.

- **Pedidos** — las comandas del local, con su código, su mesa y su estado.
  Es de solo lectura: el estado lo pone la cocina cuando entrega, y tener un
  segundo lugar donde cambiarlo solo serviría para que los dos digan cosas
  distintas.
- **Menú** — cambiar precios y nombres, marcar **Agotado** de un toque,
  destacar el plato estrella, y poner **lo que hay hoy**. Los cambios se aplican al
  instante en todos los celulares.
- **Mesas y platos** — crear, cambiar y desactivar mesas y platos. Está explicado
  aquí abajo.
- **Números** — mesas atendidas, vendido, **ticket por mesa** y tandas. Más el
  dato que más vale: **qué platos mira mucha gente pero nadie pide** (casi
  siempre les falta foto).
- **Local** — nombre, horario, dirección, WhatsApp.

El ticket se mide **por mesa, no por tanda**. Una mesa que pidió tres veces es
un cliente que gastó una vez, no tres clientes chicos: medirlo por tanda hacía
parecer que el ticket bajaba justo cuando la gente pedía más.

**Vaciar el servicio** borra las comandas, las mesas y los cobros de todo
el local. Hay que escribir `BORRAR` a mano, y **solo lo puede hacer el
gerente**: las reglas de Firebase se lo niegan a las demás cuentas.

### Mesas y platos

Solo la ve el gerente. Lo de cada día —el precio, el agotado, cuánto hay— sigue en
**Menú**, donde también entra el asador.

**Las mesas** tienen número o nombre: `12`, `Patio`, `Terraza 2`. No se pueden
repetir, y "mesa 5", "5" y "MESA 5" cuentan como la misma. Una mesa nueva sale en
la comanda en unos segundos, sin recargar, y también en la pantalla del que sirve
y en la carta del cliente. Cambiarle el nombre a una mesa ocupada no toca su
cuenta.

**Los platos** llevan nombre, precio, categoría, proteína o plato base, quién lo
prepara, acompañantes y cuánto hay hoy. El precio tiene que ser mayor que 0. Desde
que se guardan son un plato más: salen en la comanda y en la carta del cliente, y
siguen las mismas reglas para corregirse. De la menestra se escoge si el plato
puede llevar lenteja, frejol o las dos; con las dos, se pregunta al tomar el
pedido.

**Desactivar no es borrar.** Deja de salir para pedidos nuevos y nada más: la mesa
con la cuenta abierta se sigue viendo hasta que se cobre, y el plato se queda en
los pedidos que ya lo llevan, con su nombre y su precio. Se vuelve a activar con
un toque. No hay botón de borrar a propósito.

Dos cosas que no hace: **los mixtos** no se crean desde aquí, porque las carnes
que se escogen van en `js/menu-data.js`; y la **tarrina** no se le cobra a un plato
nuevo, salvo en las categorías donde la llevan todos, como los juniors.

### Para dejar los cambios fijos

Con Firebase configurado no hace falta: lo que el gerente cambia se aplica
al instante en todos los celulares y se queda guardado en la nube. Por eso
este bloque solo aparece en un local **sin** nube.

Ahí el botón **Descargar menu-data.js** genera el archivo con todo lo
editado. Se reemplaza `js/menu-data.js` en el sitio y los cambios quedan
permanentes.

> Ese archivo se genera copiando **todo** lo que hay, no una lista escrita
> a mano de campos. Antes era una lista, y cada campo nuevo del sistema de
> comandas (la estación de cada plato, las siglas, los atajos, las cuentas
> de la nube) se quedaba fuera: el archivo se veía perfecto y dejaba el
> local con el menú funcionando y las comandas muertas. `scripts/probar.js`
> compara el archivo generado contra el original plato por plato.

**Deshacer todos mis cambios** devuelve precios, nombres, acompañantes y agotados a
como estaban en el archivo —o a como se creó el plato, si es nuevo—. Las mesas, los
platos agregados y los desactivados se quedan como están. Está siempre disponible,
con nube o sin ella.

---

## La clave del panel

La clave **no** se guarda en el código. En `menu-data.js` solo va su huella
(PBKDF2-SHA256, 200.000 iteraciones, con sal). Para cambiarla:

```bash
node scripts/generar-clave.js "LaNuevaClave"
```

y se pegan en `menu-data.js` las dos líneas que imprime. Usa una frase de 12
caracteres o más: como el repositorio es público, cualquiera puede tomar la
huella y probar combinaciones en su propia computadora, y 4 dígitos son solo
10.000 posibilidades.

Además: 5 intentos fallidos bloquean 5 minutos, la sesión caduca a las 8 horas,
y el panel está fuera de Google (`robots.txt` + `noindex`).

### Hasta dónde protege

**Con Firebase configurado** —que es como está este local— la clave del
panel ya no se usa: se entra con la cuenta del dueño, y quien decide qué
puede hacer cada cuenta son las **reglas de Firebase**. Eso lo revisa el
servidor de Google contra un token firmado, así que no se puede saltar
editando el navegador. Cambiar precios, ver la venta del día y vaciar el
servicio son del gerente y de nadie más.

La pantalla de bloqueo del panel sigue ahí, pero es cortesía: sirve para
que el asador que escribe la dirección a mano reciba un mensaje claro en
vez de un panel vacío. Aunque alguien se la saltara, no podría escribir
nada — la nube se lo negaría igual.

**Sin Firebase**, la clave con huella PBKDF2 es todo lo que hay, y frena a
un curioso, no a alguien decidido: en un sitio estático el código es
visible y cualquier validación del navegador se puede saltar. Lo que
protege en ese caso es que no hay nada compartido que romper — cada
dispositivo trabaja sobre su propia copia.

---

## A prueba de ataques

El sitio es público y su código también. Se da por hecho que alguien lo va a leer
entero, así que nada de lo de abajo depende de que no se sepa.

**Lo que escribe un cliente nunca se convierte en código.** Su nombre, su nota y su
dirección los ve el mesero, la cocina y el panel. Si se pintaran tal cual, un
"nombre" con código dentro correría en el celular del local y se llevaría la cuenta
del que lo mira. Hay tres barreras, y cada una basta sola:

1. todo texto pasa por `esc()` (en el panel y la carta, `escapar()`) antes de
   dibujarse. **Si agregas un `${...}` con algo que escribe una persona, límpialo**:
   `probar.js` lee las pantallas y dice cuál falta;
2. cada página lleva arriba una política (`Content-Security-Policy`) que solo deja
   correr los `.js` del sitio y hablar con la base de datos. Por eso **no puede haber
   `onclick=""` ni `<script>` con código dentro del HTML**: el navegador no los corre.
   Un servicio nuevo de fuera —un mapa, una fuente, un contador— hay que apuntarlo ahí;
3. las reglas de Firebase no aceptan `<` ni `>` en lo que manda un cliente. La página
   los cambia por unos parecidos, para que un "gracias <3" llegue igual.

**Un robot no puede llenar la base de datos.** Lo que se puede escribir sin cuenta
tiene un tope que cumple el servidor:

| Qué | Tope |
|---|---|
| Primer pedido de un celular (`cupos`) | 100 cada diez minutos, entre todos |
| Pedir más, ya en la mesa | uno esperando a la vez; no gasta cupo |
| Llamar al mesero | una vez por minuto |
| A domicilio | los pedidos del enlace, cada 20 segundos |
| Qué platos se miran (`vistas`) | diez mil casilleros, que se reusan a la semana |

Si un robot se come los cien cupos, el cliente nuevo lee que llame al mesero. Los que
ya están pidiendo, la comanda, la parrilla y la cocina siguen igual.

**El cliente no ocupa líneas.** La nube gratis aguanta cien conexiones abiertas a la
vez. Cada carta abierta gastaba tres: con treinta y pico clientes mirando, la cocina
podía quedarse fuera. Ahora la carta pregunta al abrirse, cada cuarenta segundos y al
abrir el pedido, y cuelga. Un agotado tarda cosa de un minuto en verse en la carta; en
la comanda, lo de siempre.

**Nadie gasta la nube a propósito.** La nube gratis tiene un tope de uso al mes, y antes
cualquiera podía bajarse la carta un millón de veces hasta acabarlo: se apagaban la carta,
la comanda y la cocina. Ahora la nube no le contesta a nadie sin cuenta. El comensal pasa
por **el portero** ([portero/LEEME.md](portero/LEEME.md)), que le pregunta a la nube una vez
cada quince segundos aunque haya mil mirando, y frena al que insiste. Si alguien ataca al
portero, los comensales piden al mesero hasta que se reinicia la cuenta del día, y los
celulares guardados se quedan sin avisos; **el local no pasa por ahí y sigue igual**.

**Un celular del local perdido no borra la noche.** Las cuentas de las mesas, los
cobros y los fiados se escriben de uno en uno. Solo el gerente vacía. Un cobro hecho
no se borra ni se rebaja desde la cuenta del mesero.

**Lo que queda:** nada es imposible de tumbar. Mira de vez en cuando *Realtime Database →
Uso* en la consola de Firebase, y ten el cuaderno a mano.

**Si se pierde un celular del local**, en la consola de Firebase, *Authentication →
Users*, los tres puntos de esa cuenta → **Inhabilitar cuenta**. En menos de una hora
ese celular deja de poder escribir. Después se le pone otra clave y se vuelve a habilitar.

---

## Antes de subir cambios

> **Al publicar los cupos y el portero (diciembre de 2026) el orden es al revés:**
> primero la página y después las reglas, con el local cerrado. La página nueva funciona
> con las reglas de antes; la de antes no puede ver los agotados ni mandar pedidos con QR
> con las reglas nuevas.

> **Si cambiaste `firebase-rules.json`, publica las reglas PRIMERO** y sube el
> código después, con el local cerrado. Con el código nuevo y las reglas viejas,
> los pedidos salen pero **ninguna corrección de platos se guarda**. Con las reglas
> nuevas y algún celular con la página vieja pasa lo mismo en ese celular: manda
> pedidos y no puede corregirlos hasta que se recarga.

```bash
node scripts/probar.js     # comprueba lo que no se ve mirando la pantalla
python scripts/version.py  # obliga a los celulares a bajar el CSS y el JS nuevos
```

`probar.js` revisa las cosas que, si se rompen, no dan ningún error y se
descubren en hora pico: que el archivo que descarga el gerente no pierda
campos, que la cuenta de una mesa junte todas sus sesiones, que un pedido
del comensal no se pueda confirmar dos veces, que cada pantalla escriba
solo su campo, que cada cuenta llegue solo hasta donde le toca, que un
aviso que no sonó siga pendiente y que el ayudante no se meta con los
pedidos. Y lo que solo se ve con dos celulares a la vez: que anular lo
único de una cuenta la cierre sin tocar las demás, que un cobro no entre
dos veces, y que una respuesta atrasada de la nube no reabra la mesa que
se acaba de cobrar.

**Las reglas se prueban de verdad.** `scripts/reglas.js` lee
`firebase-rules.json` y lo evalúa como Firebase —quién escribe qué, con su
cuenta, la hora del servidor y lo que ya hay guardado—. Las pruebas del
comensal corren contra eso: el pedido a su gusto, pedir más con el pase,
cobrar la mesa y que el pase muera, llamar al mesero, retirar un pedido. Antes
se imitaban las reglas a mano, y probar la imitación no prueba el archivo que
se publica.

`version.py` marca los `.css` y `.js` de las páginas **y también la caja
del ayudante**, que es lo que hace que la anterior se tire al publicar.
Si se olvidara, una tablet podría quedarse con el JavaScript viejo dentro
— y eso ya no se arregla recargando.

> **Sube con el local cerrado y sin nada en rojo.** Lo que un celular dejó
> encolado se manda con las reglas que había cuando se anotó. Si cambias
> los permisos con pedidos todavía sin salir, esos pueden quedarse
> rebotando y el contador rojo no se apaga. Antes de subir, mira que las
> tres pantallas tengan el punto verde.
