// Formatação simples para textos do quiz:
//   - Enter vira quebra de linha
//   - **texto** vira negrito
//   - " | " vira quebra de linha (útil para "Motivo: ... | Status: ...")
// O texto é escapado antes, então nenhum HTML digitado é executado.
function formatQuizText(text) {
    const escaped = String(text || '')
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#39;');
    return escaped
        .replace(/\*\*(.+?)\*\*/g, '<strong>$1</strong>')
        .replace(/\s+\|\s+/g, '\n')
        .replace(/\r?\n/g, '<br>');
}

function setQuizText(element, text) {
    element.innerHTML = formatQuizText(text);
}
