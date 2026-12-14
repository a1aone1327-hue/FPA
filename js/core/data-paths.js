/* ==============================
   #Описание
   ============================== */
/*
 * Единственное место, где собираются пути к данным в Firestore. Сервисы не пишут "users" сами:
 * они просят у этого модуля ссылку на коллекцию или документ данных владельца.
 *
 * Зачем: по ТЗ личный и корпоративный аккаунты должны читать и хранить данные одинаково.
 * Сегодня владелец данных — пользователь, корень данных users/{uid}. Когда появится корпоративный режим,
 * корень (и проверка прав в firestore.rules) меняется здесь и в правилах, а не в каждом из сервисов.
 * Параметр ownerId — владелец данных; пока это uid пользователя.
 *
 * Профиль пользователя (users/{uid}: имя, настройки, скрытые базовые категории) всегда личный
 * и идёт отдельной функцией profileDoc.
 *
 * Общие данные приложения, которые не принадлежат пользователю (например, базовые категории), —
 * sharedDoc.
 *
 * Экспортирует: profileDoc, dataCollection, dataDoc, dataSubcollection, dataSubdoc, sharedDoc.
 * Зависит от: core/firebase.js, core/sdk/firestore.js.
 */

/* ==============================
   #Импорты
   ============================== */
import { db } from "./firebase.js";
import { collection, doc } from "./sdk/firestore.js";

/* ==============================
   #Константы
   ============================== */
const USERS = "users";

/* ==============================
   #Экспорт
   ============================== */
/** Личный профиль пользователя: users/{uid}. */
export const profileDoc = (uid) => doc(db, USERS, uid);

/** Общий документ приложения: settings/baseCategories и т. п. Читают все, меняет только администратор. */
export const sharedDoc = (collectionName, id) => doc(db, collectionName, id);

/** Коллекция данных владельца: operations, accounts, goals и т. д. */
export const dataCollection = (ownerId, name) => collection(db, USERS, ownerId, name);

/** Документ данных владельца; без id Firestore сам придумает его при записи (doc(коллекция)). */
export const dataDoc = (ownerId, name, id) => (id === undefined ? doc(dataCollection(ownerId, name)) : doc(db, USERS, ownerId, name, id));

/** Подколлекция документа данных: например, платежи кредита users/{uid}/credits/{id}/payments. */
export const dataSubcollection = (ownerId, name, id, subName) => collection(db, USERS, ownerId, name, id, subName);

/** Документ подколлекции; без subId Firestore сам придумает id при записи. */
export const dataSubdoc = (ownerId, name, id, subName, subId) => (
    subId === undefined ? doc(dataSubcollection(ownerId, name, id, subName)) : doc(db, USERS, ownerId, name, id, subName, subId)
);
