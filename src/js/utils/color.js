export const MODULE_COLOR_TOKENS = [
    'module-color-one',
    'module-color-two',
    'module-color-three',
    'module-color-four',
    'module-color-five',
    'module-color-six',
    'module-color-seven',
    'module-color-eight',
    'module-color-nine',
    'module-color-ten',
    'module-color-eleven',
    'module-color-twelve'
];

export function isModuleColorToken(value) {
    return MODULE_COLOR_TOKENS.includes(value);
}

export function getModuleColorToken(value) {
    return isModuleColorToken(value) ? value : null;
}
