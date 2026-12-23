# Guía rápida: instalar el certificado interno del equipo (`Manga Typer Internal`)

Este programa está firmado con un **certificado autofirmado de uso interno** para nuestro equipo. Instalar el certificado público en tu PC hace que Windows reconozca el `.exe` como firmado por **Manga Typer Internal** (sin el aviso de *"Editor desconocido"*) y detecte automáticamente si alguien modifica el archivo.

> **Importante:**
> - El único archivo que se comparte al equipo es **`manga-typer-internal-public.cer`** (el certificado **público**).
> - **Nunca** compartas el archivo `.pfx` ni la contraseña de firma; esos se quedan solo en la PC donde se compila el `.exe`.
> - Este certificado es solo para **uso interno del equipo**. Cuando el programa se publique para venta al público, se usará un certificado comercial reconocido de serie por Windows.

---

## Opción 1: Instalar con clics (recomendada, menos de 1 minuto)

1. Haz **doble clic** en el archivo `manga-typer-internal-public.cer`.
2. En la ventana que se abre, pulsa **Instalar certificado...**.
3. Elige **Usuario actual** (no pide permiso de administrador; si quieres aplicarlo a todos los usuarios de la PC, elige *Equipo local*) y pulsa **Siguiente**.
4. Selecciona **Colocar todos los certificados en el siguiente almacén** → pulsa **Examinar...** → elige **Entidades de certificación raíz de confianza** → pulsa **Aceptar** → **Siguiente** → **Finalizar**.
5. Windows mostrará un aviso de confirmación preguntando si confías en el certificado **Manga Typer Internal**. Pulsa **Sí**.

*(Opcional, recomendado para evitar avisos adicionales al abrir archivos descargados: repite los pasos 1–4 eligiendo esta vez el almacén **Editores de confianza**.)*

---

## Opción 2: Instalar con 1 comando en PowerShell

Abre PowerShell en la carpeta donde guardaste `manga-typer-internal-public.cer` y ejecuta:

```powershell
Import-Certificate -FilePath .\manga-typer-internal-public.cer -CertStoreLocation Cert:\CurrentUser\Root
Import-Certificate -FilePath .\manga-typer-internal-public.cer -CertStoreLocation Cert:\CurrentUser\TrustedPublisher
```

---

## Cómo comprobar que quedó bien instalado

1. Haz **clic derecho** sobre `Manga-Typer-AI-Editor-v0.1.0-Portable.exe` → **Propiedades**.
2. Abre la pestaña **Firmas digitales**.
3. Selecciona **Manga Typer Internal** → pulsa **Detalles**.
4. Debe decir: **"Esta firma digital es correcta."**

*(Si bajaste el `.exe` por chat o navegador y la primera vez Windows muestra un bloqueo de archivo descargado, en **Propiedades → General** marca **Desbloquear** y pulsa **Aceptar**.)*

---

## Cómo desinstalar el certificado (si alguna vez dejas de usar el programa)

1. Pulsa `Win + R`, escribe `certmgr.msc` y pulsa **Enter**.
2. Ve a **Entidades de certificación raíz de confianza → Certificados** (y a **Editores de confianza → Certificados** si lo instalaste ahí).
3. Busca **Manga Typer Internal**, haz clic derecho → **Eliminar**.
