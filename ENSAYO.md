# Ensayo antes del primer servicio

Media hora con los tres celulares, **antes de abrir**. No es por
desconfianza del sistema: es que nadie ha tocado nunca estas pantallas y
la primera vez que las toques no puede ser con seis mesas esperando.

Al final se borra todo lo de la prueba con un botón.

---

## Antes de empezar

- [ ] Fusionar el PR en GitHub. El sitio se actualiza solo en 1–2 minutos.
- [ ] Los tres celulares en el **wifi del local**.
- [ ] **Toca una vez la pantalla** del asador y la cocina al abrirlas. El
      navegador no deja sonar el aviso hasta que alguien la toca; si
      sigue bloqueado sale un cartel amarillo diciendolo.

Cada celular abre su dirección y **entra una sola vez** (la sesión dura
horas). Conviene guardarla en la pantalla de inicio: en Chrome, menú de
los tres puntos → *Agregar a pantalla principal*.

| Celular | Dirección | Cuenta |
|---|---|---|
| El del mesero | `…/comanda.html` | la del gerente o la del mesero |
| El del asador | `…/parrilla.html` | la del asador |
| El de la cocina | `…/cocina.html` | la de la cocina |

> Los correos de este local están en `CUENTAS.md`, que no se sube al
> repositorio.

> Arriba a la derecha de cada pantalla hay un **punto verde**. Si sale
> rojo, algo anda mal con la red y hay que resolverlo antes de seguir.

> **La menestra.** Al tocar Enviar en un pedido con platos de parrilla sale
> la pregunta *¿Cuántos con menestra de lenteja?*. En los pasos que no son de
> eso, toca **Enviar** otra vez (todas de frejol) y sigue. La prueba de
> verdad está en el paso 20.

---

## 1. Un pedido simple

**En el celular del mesero:** toca la mesa 3, escribe `3p` y toca Enviar.

- [ ] **Asador:** aparece "Mesa 3 · 3 Pollo Asado"
- [ ] **Cocina:** aparece lo mismo, más **"3 cubiertos"** en amarillo grande
- [ ] **Mesero:** la mesa 3 quedó en amarillo con el saldo `$10.50`

## 2. Que el asador vea solo lo suyo

**En el celular del mesero:** mesa 5, escribe `1co 1kj` (una costilla y un camarón al
ajillo), Enviar.

- [ ] **Asador:** ve la costilla, **no** ve el camarón
- [ ] **Cocina:** ve las dos cosas

Esto es lo que reemplaza los dos papeles. Si funciona, el resto es detalle.

## 3. Una modificación y un "para llevar"

**En el celular del mesero:** mesa 7, escribe `2c`. Toca el renglón *Carne Asada*:
marca **sin menestra**, el término **término medio** y **Para llevar**.
Cierra con Listo y Enviar.

- [ ] **Asador:** ve el término y la etiqueta 🥡, **no** ve "sin menestra"
- [ ] **Cocina:** ve las dos cosas
- [ ] **Cocina:** dice **0 cubiertos** (todo es para llevar)

## 2b. La cocina llama al salón

**En la pantalla de la cocina:** arriba, junto al punto verde, toca **Mesero**.

- [ ] El botón queda encendido y dice **Llamado**
- [ ] **En el celular del mesero:** suena un tono **distinto** al de un pedido
      nuevo, y dura unos 5 segundos
- [ ] Le sale abajo un cartel amarillo: **La cocina te llama**
- [ ] El cartel **no se va solo** hasta tocarlo (el sonido sí termina)
- [ ] **En la pantalla de servir:** NO suena nada (esa llamada no era suya)

Ahora toca **Cubiertos** desde la parrilla:

- [ ] Suena en la pantalla de **servir**, no en la del mesero
- [ ] El cartel dice **La parrilla te llama**

**El botón, en la pantalla que llamó:**

- [ ] Queda apagado y **cuenta atrás**: *Llamado 5s, 4s, 3s…*
- [ ] A los 5 segundos **vuelve solo** a decir *Mesero*, sin tocar nada
- [ ] Toca cuatro veces (esperando entre cada una): a la cuarta dice
      **Espera 34s** y se ve apagado, no encendido
- [ ] Machácalo: **no salen más llamadas**
- [ ] El botón de **Cubiertos sigue libre** — no comparten cupo

Y déjalo pasar minuto y medio sin tocar nada:

- [ ] La llamada **se apaga sola** en las dos pantallas

## 3a. Se acaba el pollo

**En el panel (pestaña Menú):** en *Lo que hay hoy*, pon cuatro números seguidos,
tocando una casilla detrás de otra: **3** en el **Pollo**, **20** en la Carne, **15**
en la Chuleta y **10** en la Costilla. Fíjate que debajo del nombre diga de qué
platos come.

- [ ] Los cuatro se quedan puestos **a la primera**, y al lado de cada uno dice
      **Guardado**
- [ ] Recarga el panel: los cuatro siguen ahí
- [ ] Escribe `5.5` en el Matambre y toca fuera: dice que solo números enteros y
      **no** borra nada

Pon ese celular en **modo avión** y cambia la Carne a **18**:

- [ ] Dice que **todavía no se guarda** y que se reintenta solo
- [ ] Quita el modo avión: en unos segundos pasa a **Guardado** sin tocar nada

**En el celular del mesero:** mesa 9, escribe `2p` y Enviar. Después `1ap`
(pollo apanado) y Enviar.

- [ ] Al escribir el segundo `2p`, el botón del pollo dice **queda 1** y no
      deja pasar de ahí
- [ ] Después del apanado, **caen los cuatro**: pollo asado, pollo apanado,
      junior de pollo y porción de pollo
- [ ] La **carne asada sigue vendiéndose** (es otra nevera)
- [ ] Los botones salen **apagados y diciendo "se acabó"**, no desaparecidos
- [ ] **En la carta del comensal** el pollo sale *Agotado hoy*

**Anula uno de los pedidos desde la comanda:**

- [ ] El pollo **vuelve a poderse pedir** sin tocar nada más

**Y el otro caso:** en el panel marca **Agotado** solo en *Pollo Apanado*.

- [ ] Cae **solo el apanado**; el pollo asado y la porción siguen vivos

## 3a-bis. Dos tomando pedido a la vez (el más importante)

Hacen falta **dos celulares**: el del mesero y el del asador.

**En el panel:** pon **6** en la Costilla.

1. Los dos entran a su comanda, cada uno a una mesa distinta
2. Los dos anotan **6 costillas** (y el asador, además, 2 colas)
3. Envía **primero el mesero**
4. Envía **después el asador**

- [ ] A la parrilla llegan **6 costillas en total**, no 12
- [ ] Al asador le sale un aviso rojo que **no se va solo**: *Otro se les adelantó*
- [ ] Dice **6 Costilla** bajo "NO se mandó"
- [ ] **Sus 2 colas sí salieron** — el resto del pedido no tiene la culpa
- [ ] El aviso no se cierra hasta tocar *Entendido, voy a la mesa*

Antes de seguir, en el panel toca **Quitar todos los números**: los pasos que vienen
piden pollo y costilla.

## 3b. Un plato solo con patacones y ensalada

**En el celular del mesero:** mesa 7, escribe `1co`. Toca el renglón
*Costilla* y marca **Solo patacones y ensalada** (la ficha con la barra
amarilla). Listo y Enviar.

- [ ] Al marcarla, si había alguna ficha de "sin ..." encendida, **se apaga**
- [ ] **Cocina:** el renglón dice **SOLO PATACONES Y ENSALADA**
- [ ] **Asador:** ve la costilla y **no** dice nada de patacones
- [ ] La costilla sigue costando **$5.50** en la cuenta
- [ ] El contador de arroz de la cocina **no** subió por esa costilla

## 4. Una segunda tanda

**En el celular del mesero:** vuelve a la mesa 3, escribe `1ar` y Enviar.

- [ ] El código nuevo es **`M3b · 1 Arroz`**, no `M3`
- [ ] La cuenta de la mesa 3 subió a `$12.00`

## 5. Entregar

**En el asador:** toca **"Ya lo saqué"** en la mesa 3.

- [ ] Sale del tablero del asador y queda plegado abajo
- [ ] **La cocina lo sigue viendo** — todavia tiene que emplatar

**En la cocina:** toca **ENTREGADO** en la mesa 3.

- [ ] Desaparece de la cocina **y del asador**
- [ ] En el del mesero, la mesa 3 sigue abierta con su cuenta

## 6. Cobrar dividido

**En el celular del mesero:** mesa 3 → Cobrar. Toca **+** una vez en Pollo Asado y
cobra en **Efectivo**.

- [ ] Quedan `$8.50` y la mesa **sigue abierta**
- [ ] "Seleccionar todo lo que falta" → Transferencia → **la mesa se libera sola**

## 7. Un mixto (el que más se equivoca)

**En el celular del mesero:** mesa 8, escribe `1x2`, Enviar **sin tocar nada más**.

- [ ] **No te deja mandarlo** y se abre solo el cuadro de las carnes
- [ ] Escoge Pollo y Carne, Listo, Enviar
- [ ] **Asador:** ve "Mixto 2 Carnes · Pollo + Carne", entero

## 8. Un pedido desde el celular de un cliente, con su QR

Abre el menú en **otro** celular (o de incógnito), entre las 5:50 y las 10:30
de la noche.

- [ ] Arriba se ven **los tres pasos** para pedir. (Fuera de esa hora dice desde
      cuándo se puede, y el botón de enviar está gris)
- [ ] Baja hasta el final: *"¿Vienes con niños? Ver platos para niños"*,
      **cerrado**. Los juniors no salen en ningún otro sitio de la carta
- [ ] Agrega un pollo: el botón pasa a decir **"1 en tu pedido"** con − y +

Abre el pedido, toca *Enviar mi pedido* → mesa 9.

- [ ] Al cliente le sale un **código QR** y *"Falta un paso: muéstrale este
      código al mesero"*
- [ ] Al mesero **no** le aparece nada solo, y al asador tampoco
- [ ] **Mesero:** toca **Escanear el pedido de un cliente** y apunta al QR
      (la primera vez el celular pide permiso para la cámara)
- [ ] Se abre el pedido con la **mesa 9 marcada**. Toca la **mesa 4** (como si
      se hubieran equivocado) → **Aceptar y enviar**
- [ ] Le llega al asador, **en la mesa 4**
- [ ] En el celular del cliente, en unos segundos: **"¡Listo! El mesero confirmó
      tu pedido"**
- [ ] Escanea **el mismo QR otra vez** (o desde otro celular): dice **"Ese
      pedido ya se aceptó"** y no ofrece aceptarlo
- [ ] Prueba también con la **cámara normal** del celular del mesero: el QR
      abre la comanda con el pedido

Otro pedido igual, pero ahora tocas **Rechazar**:

- [ ] No llega a la cocina, y al cliente le sale que **no se aceptó** con un
      botón para volver a armar su pedido

Y uno **para llevar** (el botón de debajo de las mesas): el cliente pone su nombre, el mesero lo ve con ese
nombre, y al aceptarlo aparece entre los para llevar **con su tarrina**.

## 8b. El cliente pide a su gusto, y pide más sin escanear

**Desde el celular de un cliente:** agrega **dos Carne Asada**. Abre el pedido
y toca **Cambiar uno**.

- [ ] La hoja dice *"Cambias solo este plato. El otro sigue como estaba"*
- [ ] Marca **Sin arroz**, **Término medio** y **Lenteja** → **Listo**: quedan
      dos renglones, uno como viene y otro con *sin arroz · término medio ·
      menestra de lenteja*
- [ ] Debajo, en *¿Algo de tomar?*, salen **bebidas**, y ni arroz ni menestra:
      el plato ya los trae
- [ ] Agrega un **Mixto 2 Carnes**: se abre su hoja y **no deja agregarlo**
      hasta escoger dos carnes. Escoge Pollo y Chuleta
- [ ] Marca **Este plato es para llevar** en uno: el pedido suma la **tarrina**
      con su nombre

Envíalo para la **mesa 6** y, antes de que el mesero lo escanee, toca
**Cambiar mi pedido**:

- [ ] Lo que tenía vuelve al carrito. Quita algo y vuelve a enviarlo: sale
      **otro** código
- [ ] **Mesero:** escanea el código **viejo** → *"El cliente cambió o retiró
      este pedido"*
- [ ] Escanea el **nuevo**: cada plato se lee con lo que eligió, y al aceptar,
      la pregunta de la menestra **ya viene con la lenteja marcada** y dice
      *"El cliente marcó en su celular 1 de lenteja"*
- [ ] **Cocina:** *sin arroz* y *término medio* en su plato, y el mixto con sus
      dos carnes. **Parrilla:** el mixto con sus carnes
- [ ] **Cliente:** *"¡Listo! El mesero confirmó tu pedido"*. Abajo, la barra dice **Mesa 6** y cuánto hace que se
      aceptó — no inventa lo que pasa en la cocina

**El mismo cliente pide dos colas:**

- [ ] Ya no le pregunta la mesa: el botón dice **Enviar a la mesa 6**, y sale de
      un toque, sin código
- [ ] **Mesero:** sin tocar nada, en unos segundos le suena y le sale arriba
      **Desde las mesas · Mesa 6 pide más**. Si estaba en otra pantalla, le
      sale un cartel azul arriba
- [ ] Lo abre: *"Se suma a su cuenta"*, sin escoger mesa → **Aceptar**. La
      mesa 6 cobra las dos tandas juntas (M6 y M6b)
- [ ] Manda **otro** pedido de más **antes** de que el mesero acepte el
      primero: le dice que espere

**El cliente toca la barra de abajo → Mi mesa:**

- [ ] Ve lo que pidió desde su celular, con el total, y la aclaración de que
      la cuenta de la mesa la lleva el mesero
- [ ] **Pedir la cuenta** → al mesero le sale *"Mesa 6 pide la cuenta"* →
      toca **Voy** → en el cliente: *"El mesero ya vio…"*
- [ ] Vuelve a tocar **Llamar al mesero** enseguida: le pide esperar un minuto

**El mesero cobra la mesa 6.** Desde el celular del cliente, pide otra cola:

- [ ] Le dice que su cuenta ya se cerró, le pregunta la mesa y le da su código QR.
      La cola que eligió sigue ahí

**Que siempre pueda pedir otra vez.** Con un celular de cliente:

- [ ] Envía una chuleta y **no** la escanees. Cierra el código: abajo queda la
      barra **amarilla**, *"Falta mostrarle el código al mesero"*
- [ ] Agrega una cola y abre el pedido: arriba dice **"Ya pedido… 1 Chuleta"** y
      el total es el de las dos. **Enviar todo junto** → un código nuevo con las dos
- [ ] Ahora haz como si el mesero se la hubiera tomado **de palabra**: toca **El
      mesero ya me lo anotó**. La barra desaparece, y lo que pida después sale
      **sin** la chuleta
- [ ] Envía otro pedido, no lo escanees y, desde el panel, **vacía el servicio**.
      En unos segundos la barra del cliente se pone **roja**. Tócala → **Volver a
      enviarlo** → sale
- [ ] Pon el celular en **modo avión** y toca Enviar: el aviso rojo sale **encima**
      de la ventana, y el pedido no se pierde

## 9. Sin wifi (el más importante)

**Quítale el wifi al celular del mesero** (modo avión) y manda un pedido a la mesa 2.

- [ ] Arriba sale en rojo **"1 sin enviar"**, parpadeando
- [ ] El aviso dice "enviando…" y a los dos o tres segundos **"anotado — SIN
      RED"**; no dice "enviado"
- [ ] A los 8 segundos sale un **cartel rojo**, suena y vibra: *"M2 · …
      TODAVÍA NO LLEGA a la cocina"*
- [ ] Manda otro a la mesa 3: el cartel los junta, *"2 pedidos TODAVÍA NO
      LLEGAN"*, y se puede seguir anotando debajo
- [ ] Toca **Ya avisé de palabra**: el cartel se quita y deja de sonar, pero
      arriba sigue en rojo
- [ ] Al asador **no** le llegó (correcto: todavía no salió)

**Vuelve a poner el wifi.** Sin recargar nada:

- [ ] El rojo se apaga solo en unos segundos y dice *"… ya llegó"*
- [ ] El pedido aparece en el asador, **una sola vez**

Ahora al revés: **quítale el wifi al celular de la cocina** y espera medio
minuto.

- [ ] La cocina se pone con **borde rojo** y dice **"No se está recibiendo"**
- [ ] Al devolverle el wifi, vuelve sola

Esto último es lo que más me importa que veas: una pantalla de cocina
desconectada se ve igual de vacía que una sin pedidos. Tiene que gritarlo.

## 9b. Que ningún pedido se quede por el camino

**Que la cocina diga que lo tiene.** Con la parrilla y la cocina abiertas,
cada una con su cuenta, manda un almuerzo a la mesa 2:

- [ ] En la mesa, la tanda dice **"En preparación ✓ parrilla ✓ cocina"** a los
      uno o dos segundos

**Nadie lo está mirando.** Cierra la parrilla y manda otro a la mesa 3:

- [ ] A los 40 segundos: *"M3 · … no lo han visto en la parrilla"*, con sonido
- [ ] Abre la parrilla: el pedido está ahí y el cartel se quita solo

**Escrito y sin enviar.** En la mesa 4 pon dos platos y vuelve a las mesas
**sin tocar Enviar**:

- [ ] La mesa 4 dice **"sin enviar"**
- [ ] Al minuto: *"Mesa 4: NO enviaste el pedido"*, con **Borrarlo** y **Abrirlo**
- [ ] **Abrirlo** trae los dos platos tal como estaban; envíalo y todo se quita

---

## 10. Que cada cuenta llegue solo hasta donde le toca

Cada celular entra con **su** correo. Estas cuatro pruebas se hacen
escribiendo la direccion a mano en el celular equivocado.

**En el celular del asador:**

- [ ] `.../panel.html` → **no lo deja entrar**. Dice que esa cuenta es del
      local pero no la del gerente
- [ ] `.../comanda.html` → **no lo deja**, y le dice que su pantalla es
      `parrilla.html`
- [ ] `.../cocina.html` → **si entra**, con una franja azul arriba que dice
      "estas mirando la cocina" y **las tarjetas sin boton**

**En el celular de la cocina:**

- [ ] `.../parrilla.html` → **si entra**, mirando, sin boton de "Ya lo saque"

**En el tuyo:** con tu cuenta entras a todo y puedes tocar todo.

> Si alguna cuenta no entra a la suya, casi siempre es que el uid quedo
> mal copiado. Estan en `js/menu-data.js` (lista `EQUIPO`) y en
> `firebase-rules.json`, y los dos tienen que decir lo mismo.

## 11. Que el mismo pedido no entre dos veces

Con **dos** celulares abiertos en `comanda.html` (el tuyo y el del
mesero), manda un pedido con QR desde el celular de un cliente a la mesa 4.

- [ ] Los **dos** escanean el QR y ven el pedido
- [ ] Tocas **Aceptar y enviar** en el tuyo → se crea la comanda
- [ ] En el del mesero, tocas Aceptar también → dice **"Ese pedido ya se
      aceptó"** y **no** crea una segunda comanda
- [ ] En el asador aparece **una sola** tarjeta de la mesa 4

## 11b. A domicilio

**En el panel**, pestaña **Domicilio**: escribe `Prueba`, vale **1 hora**,
admite **1 pedido** → **Crear enlace** → **WhatsApp** y mándatelo.

- [ ] Abre el enlace en otro celular: arriba dice **"Estás haciendo un
      pedido a domicilio"**
- [ ] Agrega algo → **Continuar con la dirección** → pon nombre, teléfono y
      toca **Usar mi ubicación de ahora** (o escribe la calle) → **Enviar**
- [ ] Al cliente le sale **"pendiente de aceptación"**
- [ ] **Mesero:** aparece **"1 a domicilio por aceptar"**, en verde. Al
      tocarlo ve la dirección, el teléfono y **Abrir en Google Maps**
- [ ] No llegó a la cocina. **Aceptar y enviar** → llega a nombre de
      **Domicilio · …**, para llevar y con su tarrina
- [ ] El cliente ve **"Tu pedido fue aceptado"**
- [ ] Vuelve a abrir el enlace: dice que **ya se usó** (admitía uno)
- [ ] En el panel el enlace figura **"Ya se usó · 1 de 1"**

Crea otro enlace y tócale **Desactivar**:

- [ ] Al abrirlo, el cliente lee que **ya no está activo** y no puede pedir
- [ ] Cámbiale una letra al final de la dirección: dice que **no es válido**

## 12. Que solo tu puedas vaciar el servicio

- [ ] Con tu cuenta, `panel.html` → **Vaciar el servicio** funciona
- [ ] Ninguna otra cuenta llega a esa pantalla, y aunque llegara, la nube
      le negaria el borrado

## 13. Un pedido para llevar

**En el celular del mesero:** toca **Pedido para llevar**, escribe `2p`.

- [ ] El boton de abajo **no dice Enviar**: dice "Escribe el nombre"
- [ ] Escribe `Carlos` → el boton pasa a **Enviar**
- [ ] En el total aparecen **2 tarrinas** ($0.50) sin haberlas pedido
- [ ] **Asador:** la tarjeta dice **CARLOS** en grande, no "LLEVAR"
- [ ] **Cocina:** tambien ve el nombre, y **no** ve la tarrina

Ahora manda otro para llevar a nombre de `Luis`, con `1c`.

- [ ] En la pantalla de mesas, debajo del boton, aparecen **los dos**
      con su nombre y su saldo
- [ ] Tocas el de Carlos → ves solo lo suyo, no lo de Luis
- [ ] Lo cobras → desaparece de la lista y el de Luis **sigue ahi**

## 13b. Anular un pedido para llevar

Toca **Pedido para llevar** otra vez.

- [ ] El campo del nombre sale **vacio**, no con el nombre del anterior

Escribe `Rosa`, `1p`, Enviar. Sin salir de esa cuenta, agregale `1c` y Enviar:
son dos tandas al mismo nombre.

- [ ] Tocas **Anular** en una de las dos → Rosa **sigue** en la lista, y
      debe solo la tanda que queda
- [ ] Anulas la otra → el aviso dice que **el pedido quedo cerrado**
- [ ] En la pantalla de mesas **Rosa ya no esta**. El de Luis sigue ahi
- [ ] En el otro celular y en **Servir**, Rosa desaparece en unos segundos
      (como mucho seis), sin vaciar nada
- [ ] **Asador y cocina:** las tarjetas de Rosa ya no estan

Lo mismo con una mesa: mesa 8, `1p`, Enviar, y **Anular**.

- [ ] La mesa 8 queda **libre**, no "ocupada" con `$0.00`

Y el que se equivoca de cuenta: con el de Luis todavia abierto, anota otro
para llevar a nombre de `Uber`. Vuelve a mesas, toca el de **Luis** y agregale
una cola.

- [ ] La cola sale en la cuenta de **Luis**, no en la de Uber

## 13c. Cobrar en efectivo, y que se quede cobrado

**En el celular del mesero:** mesa 10, `2p`, Enviar → Cobrar →
"Seleccionar todo lo que falta" → **Efectivo**.

- [ ] Dice **Mesa cerrada** y la mesa 10 queda **libre**
- [ ] Quedate mirando la pantalla de mesas diez segundos: la mesa 10
      **no vuelve a salir ocupada** ni con `$0.00`

Ahora con **dos celulares** y un para llevar a nombre de `Ana`: los dos entran
a su cuenta → Cobrar → "Seleccionar todo lo que falta". **No toquen Efectivo
todavia.** Cobra primero uno; espera diez segundos; toca Efectivo en el otro.

- [ ] Al segundo le dice **"Esa cuenta ya estaba cobrada"**, no "Pedido
      cobrado", y lo devuelve a las mesas

## 14. Corregir: los primeros 3 minutos

**En el celular del mesero:** mesa 4, escribe `1p`, Enviar.

- [ ] **Asador:** la tarjeta sale **enseguida**, no a los tres minutos
- [ ] **Mesero:** debajo de la tanda dice **"Editable completo – quedan 2:5…"**,
      con los segundos bajando
- [ ] Tocas **Editar**, cambias el pollo por chuleta, Guardar cambios
- [ ] **Asador:** la tarjeta se actualiza sola, y **no** dice EDITADO

Deja esa mesa abierta y espera a que se acaben los tres minutos.

- [ ] El cartel cambia **solo** a **"Solo acompañantes – en preparación (va en la
      posición 1)"**, y el botón a **Cambiar acompañantes o bebidas**
- [ ] Al abrirlo, la chuleta tiene un candado: **no** se puede quitar ni cambiar
- [ ] Tócala y quítale la **ensalada** → Listo → Guardar cambios
- [ ] **Asador:** la tarjeta dice **EDITADO**, la hora y *Chuleta: completo → sin
      ensalada*. El plato también va marcado
- [ ] Recarga la pantalla del asador: la etiqueta **sigue ahí**
- [ ] Ábrela otra vez y agrega una cola → sí deja
- [ ] Agrega otro pollo → sale como **tanda nueva**, `M4b`

**Sin señal:** manda `1p` a la mesa 6, toca **Editar**, cámbialo por `1c`, pon el
celular en modo avión y guarda.

- [ ] Dice **"Sin conexión: el cambio NO se guardó"** y lo escrito sigue ahí
- [ ] Quita el modo avión y guarda otra vez → entra

## 14b. La cola del asador: las cinco mesas

La más importante de corregir. Empieza con la pantalla del asador **vacía**.

**En el celular del mesero**, manda una por una y en este orden:

| Puesto | Mesa | Escribe |
|---|---|---|
| 1 | 3 | `3ch 2p` |
| 2 | 2 | `2p` |
| 3 | 5 | `5c` |
| 4 | 8 | `1p` |
| 5 | 1 | `3ch` |

- [ ] **Asador:** salen las cinco, numeradas del 1 al 5 en ese orden

**Espera tres minutos** desde la última y entra a cada mesa:

- [ ] Mesas 3, 2, 5 y 8: **"Solo acompañantes – en preparación"**, con su posición
- [ ] Mesa 1: **"Editable completo – posición 5 en cola"**
- [ ] En la mesa 1, **Editar**, cambia una chuleta por un pollo y guarda →
      **Asador:** *EDITADO … Chuleta → Pollo Asado*

Ahora lo que de verdad importa. **Mesero:** toca **Editar** en la mesa 1, quita una
chuleta y **no guardes**. **Asador:** mantén **Ya lo saqué** en la mesa 3.

- [ ] La mesa 1 pasa a la posición **4** y **se bloquea sola** en el celular del
      mesero, sin tocar nada. Le dice por qué, y la chuleta vuelve
- [ ] La proteína ya no se puede cambiar; la ensalada y la menestra, sí
- [ ] **Anula** la mesa 2 → **Asador:** las demás suben otro puesto

## 15. Que no se pueda anular lo que ya salio

**En el asador:** manten apretado **un segundo** en un pedido de la mesa 4.

- [ ] Se ve una **barra que avanza**; si sueltas antes, no pasa nada
- [ ] Al completarse, sale del tablero

**En el mesero:** vuelve a la mesa 4.

- [ ] Ya **no hay boton de Anular**: en su lugar dice que el asador ya lo saco
- [ ] La tanda dice **"Solo bebidas y porciones – ya salió de la parrilla"**: una
      cola se agrega, los platos ya no se tocan

## 16. La cocina marca plato por plato

**En el mesero:** mesa 7, escribe `1p 4ch`, Enviar.

- [ ] **Cocina:** ve **cuatro renglones de Chuleta**, no "4x Chuleta"
- [ ] El boton de abajo dice **"Faltan 5 por marcar"** y esta apagado
- [ ] Marcas el pollo y tres chuletas → dice "Falta 1 por marcar"
- [ ] Marcas la cuarta → recien ahi se enciende **ENTREGADO**

## 17. El orden, en la tablet

**En la tablet de la cocina**, con tres o cuatro pedidos en pantalla:

- [ ] Cada tarjeta tiene su numero **1, 2, 3** en un circulo
- [ ] El primero dice **EMPIEZA POR ESTE** y ocupa el ancho entero
- [ ] Se sabe cual sigue **sin mirar ninguna hora**

## 18. El asador tomando un pedido

**En el celular del asador:** toca **Tomar pedido**.

- [ ] Entra, y puede anotar mesa o para llevar igual que el mesero
- [ ] En una mesa con cuenta abierta, **no le aparece el boton Cobrar**

## 19. Cambiar de mesa

**En el mesero:** mesa 5, manda `2p`. Luego entra a la mesa 5.

- [ ] Abajo hay **Cambiar de mesa**
- [ ] Solo salen las mesas **libres**
- [ ] Escoges la 9 → la 5 queda libre y la 9 tiene la cuenta entera
- [ ] **Asador:** el codigo paso de `M5` a `M9`

## 20. Cada plato con lo suyo, y su menestra

**El caso de la casa.** En el mesero, mesa 3, escribe `3c` → una fila de
**3 Carne Asada**. No sale nada de menestra: eso se pregunta al final.

1. Toca la fila → la hoja dice *Cambias solo este plato. Los otros 2 siguen como
   estaban*, y **no** pide la menestra. Toca **Para llevar** → debajo aparecen
   **Lenteja** y **Frejol** (no toques ninguna) → Listo
2. Toca otra de las carnes → **Solo patacones y ensalada** → Listo

- [ ] Quedan tres filas: una carne · una con patacones · una para llevar
- [ ] Hay **una** tarrina, no dos

Toca **Enviar**:

- [ ] **No sale nada todavía**: se abre *¿Cuántos con menestra de lenteja?*
- [ ] Arriba, **1 plato en la mesa** con su − y +; debajo, aparte, la **Carne
      Asada 🥡 para llevar** con el suyo. La de patacones no sale
- [ ] Toca **+** en la de **para llevar** → abajo dice **1 de lenteja · 1 de frejol**
- [ ] Toca **Enviar** → **Cocina:** arriba **MENESTRA EN LA MESA · 1 de frejol**;
      la que se llevan dice *🥡 llevar · menestra de lenteja*; la carne de la mesa
      no dice cuál; la otra, *SOLO PATACONES Y ENSALADA*
- [ ] **Asador:** no dice nada de menestra; sí ve cuál es para llevar
- [ ] **Servir:** al tocar la mesa 3, la que se llevan dice su menestra y debajo
      de la tanda sale *Menestra en la mesa: 1 de frejol*

**Todas de frejol:** mesa 4, escribe `2p`, Enviar y **Enviar** otra vez sin
marcar nada.

- [ ] La pregunta tiene **un solo renglón**: *2 platos en la mesa*
- [ ] **Cocina:** *MENESTRA · 2 de frejol*

**Dos de cuatro:** mesa 5, escribe `4p`, Enviar, toca **+** dos veces.

- [ ] Un solo número, sin decir cuál pollo: abajo, **2 de lenteja · 2 de frejol**
- [ ] **Cocina:** *MENESTRA · 2 de lenteja · 2 de frejol*, y ningún pollo dice cuál
- [ ] En la pregunta, **Todas de lenteja** las marca todas de un toque

**Cerrar la pregunta:** mesa 7, escribe `1co`, Enviar, toca + y cierra con la ✕.

- [ ] No sale nada y vuelves al pedido; al tocar Enviar otra vez, pregunta desde cero

Ciérrala otra vez. **Para llevar y de vuelta:** toca la costilla → **Para
llevar** → **Lenteja** → **Para llevar** otra vez → Listo.

- [ ] Al quitarle *para llevar* desaparecen Lenteja y Frejol, y la fila queda
      sin menestra

**Sin arroz:** en esa misma mesa 7 escribe `1p`, toca el pollo, quítale el
**arroz** → Listo, y Enviar.

- [ ] La costilla va en *1 plato en la mesa*, y el **pollo sin arroz** sale
      aparte, en su renglón: su menestra va sola, en otro plato

**Los que no la llevan:** mesa 6, escribe `1ap 1pj` (pollo apanado y pescado
al ajillo).

- [ ] Enviar los manda **de una**, sin pregunta

**Un mixto:** mesa 8, escribe `1x3`, escoge las tres carnes y Enviar.

- [ ] La pregunta dice **1 plato en la mesa**, no tres

**Corregir:** mesa 10, escribe `2p`, Enviar y Enviar. Enseguida —dentro de los 3
minutos— toca **Editar**, agrega `1c` y toca **Guardar cambios**.

- [ ] La pregunta sale con **3 platos en la mesa** y lo que ya tenía (0 de
      lenteja); toca **+** y **Guardar cambios**
- [ ] **Cocina:** la tarjeta se actualiza sola: *1 de lenteja · 2 de frejol*

Pasados los 3 minutos, en esa misma mesa toca **Cambiar acompañantes o bebidas**:

- [ ] Los platos salen con candado, y debajo hay un renglón **Menestra de la mesa**
- [ ] Toca **Cambiar**, ponle **+** y guarda → **Cocina:** *2 de lenteja · 1 de
      frejol*, y la tarjeta dice **EDITADO**
- [ ] Agrega `1p` y guarda → la pregunta es solo por ese pollo, y sale como
      tanda nueva

**Desde el celular de un cliente:** pide **dos** pollos para la mesa 9.

- [ ] En el mesero, al tocar **Aceptar y enviar** sale la misma pregunta:
      *2 platos en la mesa*
- [ ] Toca **+** una vez → **Cocina:** *MENESTRA · 1 de lenteja · 1 de frejol*
- [ ] Si el cliente ya marcó la lenteja en su celular, la pregunta sale con
      eso puesto y lo dice: se confirma de un toque

## 21. Una mesa y un plato nuevos

Con **tu** cuenta, en `panel.html` → pestaña **Mesas y platos**. Usa una mesa y un
plato que vayas a tener de verdad: no se borran, solo se desactivan.

**La mesa.** Deja la comanda abierta en el celular del mesero. En el panel, **Agregar
mesa** → `12` → Guardar.

- [ ] En la comanda sale la mesa 12 en unos segundos, **sin recargar**
- [ ] Agregar otra vez `12`, o `mesa 12` → **"Ya existe Mesa 12"**
- [ ] Agrega `Patio` → sale con su nombre
- [ ] Manda un pedido a `Patio` y desactívala: el panel avisa que tiene una cuenta
      abierta, y el mesero **la sigue viendo**. Al cobrarla, deja de salir

**El plato.** **Agregar plato** → `Lomo Fino`, precio `0`, categoría Parrillas.

- [ ] No lo deja guardar: pide un precio mayor que 0
- [ ] Ponle `6.50`, en *Proteína o plato base* **Ninguna de estas**, las **dos**
      menestras, y **4** en *Cuánto hay hoy* → Guardar
- [ ] En unos segundos sale en la comanda y en la carta del cliente
- [ ] Pídelo en la mesa 3: pregunta la menestra, le sale al asador, y en la comanda
      dice que **quedan 3**
- [ ] Pasados los 3 minutos tiene candado como los demás, y la ensalada se le quita
- [ ] Desactívalo: ya no sale para pedir, y en la mesa 3 **sigue en la cuenta**

## 22. Que nadie se cuele

Haz de cliente con mala idea, desde un celular sin cuenta.

- [ ] Pide **para llevar** con el nombre `<b>Ana</b>` y en la nota `<h1>HOLA</h1>`
- [ ] **Mesero:** al escanear se lee tal cual, con sus signos y en letra normal. Si
      sale **en negrita o gigante**, para todo y avísame: no publiques
- [ ] Acéptalo → en **parrilla**, **cocina**, **servir** y en el **panel** se lee igual
- [ ] A domicilio, pega `https://ejemplo.com` como ubicación: no lo deja enviar
- [ ] Marca un plato **Agotado** en el panel: en la comanda sale en segundos; en la
      carta del cliente, antes de un minuto —o al momento si abre su pedido—
- [ ] En el celular del cliente, toca los juegos mientras espera: abren y cierran

## 23. Que suene guardado

En el celular de la parrilla y en el de la cocina, con su cuenta: el botón amarillo
**Pulsa aquí para activar las notificaciones** → **Permitir** → **apaga la pantalla
enseguida**.

- [ ] Antes de permitir, cierra la pregunta tocando fuera: el botón dice *Faltó tocar
      Permitir* y al pulsarlo vuelve a preguntar
- [ ] Con las notificaciones bloqueadas en los ajustes: salen los pasos, y al
      permitirlas se activan solas
- [ ] La comanda y la pantalla de servir no tienen ese botón

- [ ] A los diez segundos suena uno de prueba en ese celular, y en ningún otro
- [ ] **Parrilla y cocina guardadas.** El mesero manda 2 costillas y una sopa a la mesa 5:
      a la parrilla le suena *Mesa 5 · 2 Costilla*, y a la cocina todo
- [ ] Manda otro sin tocar el primero: un solo aviso con los dos
- [ ] Tócalo: abre su pantalla con los pedidos, y el aviso se quita
- [ ] **Desliza la aplicación para cerrarla** y manda otro pedido: suena igual
- [ ] Un pedido de solo bebidas no le suena a nadie
- [ ] Cambia un plato: suena *Cambió · Mesa 5*, con lo que cambió
- [ ] **Anula** un pedido: no suena nada, y se anula como siempre
- [ ] La campana y un cliente que pide la cuenta **no** mandan aviso: salen en la
      pantalla del mesero, como siempre
- [ ] Con la cocina **abierta y a la vista** suena ella como siempre, una sola vez
- [ ] **Salir** de la cuenta en un celular: ya no le llega nada

---

## Dejar limpio

**En el celular del mesero:** `panel.html` → pestaña **Pedidos** → **Vaciar el
servicio** → escribe `BORRAR`.

- [ ] Todas las mesas quedan libres
- [ ] Los números vuelven a cero

El menú, los precios y las bebidas guardadas **no** se tocan. Las mesas y los platos
que creaste solo para probar, desactívalos en **Mesas y platos**.

---

## Esta noche

Recomendación en serio: **no botes el cuaderno todavía.** Anota en paralelo
las primeras dos o tres noches. Si algo falla en hora pico, tienes con qué
seguir sin que nadie se quede sin comer, y de paso vas a ver dónde el
sistema es más lento que el papel — que es lo que hay que arreglar después.

Si algo no cuadra en el ensayo, anota **qué pantalla, qué tocaste y qué
esperabas** que pasara. Con eso se arregla rápido.
