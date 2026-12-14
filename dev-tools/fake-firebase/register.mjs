/* ==============================
   #Описание
   ============================== */
/*
 * Подключает подставку Firebase в Node: адреса https://www.gstatic.com/firebasejs/... заменяются
 * на файлы из dev-tools/fake-firebase. Используется так:  import "./fake-firebase/register.mjs";
 * ДО импорта модулей приложения.
 */
import { register } from "node:module";

register(new URL("./hooks.mjs", import.meta.url));
