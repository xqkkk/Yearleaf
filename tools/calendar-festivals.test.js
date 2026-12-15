'use strict';
const test = require('node:test');
const assert = require('node:assert/strict');
const i18n = require('../shared/i18n');
require('../shared/i18n-en');
const { names, suffix } = require('../shared/calendar-festivals');
const reader = require('../shared/calendar-reader');

test('按公历日标注传统节日、节气和公历节日，同日双节不相互覆盖', () => {
    for (const [date, label] of Object.entries({
        '1900-01-31':'春节', '2024-04-04':'清明节', '2026-02-16':'除夕', '2026-02-17':'春节',
        '2026-03-03':'元宵节', '2026-04-05':'清明节', '2026-05-10':'母亲节', '2026-06-19':'端午节',
        '2026-06-21':'父亲节', '2026-08-19':'七夕节', '2026-09-25':'中秋节', '2026-10-18':'重阳节',
        '2026-12-22':'冬至', '2026-12-25':'圣诞节', '2027-02-06':'春节', '2030-02-03':'春节',
        '2057-10-06':'重阳节', '2100-02-09':'春节', '2022-01-10':'腊八节', '2022-12-30':'腊八节'
    })) assert.ok(names(...date.split('-').map(Number)).includes(label), date);
    assert.deepEqual(names(2020, 10, 1), ['国庆节','中秋节']);
    assert.equal(suffix(2026, 2, 18), '');
    assert.equal(suffix(2027, 2, 7), '');
    assert.equal(suffix(2101, 12, 25), ' · 圣诞节');
    assert.match(reader.dateLabel('2026-02-17'), /春节$/);
    assert.equal(reader.hasContent({}), false);
});

test('1900–2100 每年只有一个春节和端午，闰月不重复，除夕和元宵跨公历月正确', () => {
    for (let year=1900; year<=2100; year++) {
        const found = {};
        for (let ts=Date.UTC(year,0,1); ts<Date.UTC(year+1,0,1); ts+=86400000) {
            const date = new Date(ts);
            for (const name of names(year, date.getUTCMonth()+1, date.getUTCDate())) (found[name] ||= []).push(ts);
        }
        for (const name of ['春节','除夕','元宵节','清明节','端午节','中秋节','重阳节','七夕节','冬至','母亲节','父亲节'])
            assert.equal(found[name]?.length, 1, year + name);
        assert.equal(found.春节[0] - found.除夕[0], 86400000);
        assert.equal(found.元宵节[0] - found.春节[0], 14 * 86400000);
        if (year===2023) assert.equal(found.腊八节, undefined);
    }
});

test('月份重绘、切换语言不缓存上次的文字', () => {
    try {
        i18n.init('en');
        assert.deepEqual(names(2026,6,19), ['Dragon Boat Festival']);
        assert.deepEqual(names(2020,10,1), ['National Day', 'Mid-Autumn Festival']);
        assert.match(reader.dateLabel('2026-12-25'), /Christmas$/);
    } finally { i18n.init('zh'); }
    assert.deepEqual(names(2026,12,25), ['圣诞节']);
});
