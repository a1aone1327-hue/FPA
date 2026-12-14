/* Хук загрузчика Node: подменяет Firebase SDK по ссылке на подставки. */
const MAP = {
    "firebase-app.js": "app.mjs",
    "firebase-firestore.js": "firestore.mjs",
    "firebase-auth.js": "auth.mjs"
};

export async function resolve(specifier, context, nextResolve) {
    if (specifier.startsWith("https://www.gstatic.com/firebasejs/")) {
        const file = MAP[specifier.split("/").pop()];
        if (file) return { url: new URL(`./${file}`, import.meta.url).href, shortCircuit: true };
    }
    return nextResolve(specifier, context);
}
