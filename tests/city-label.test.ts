import test from 'node:test';
import assert from 'node:assert/strict';
import {ukrainianCity,ukrainianRegion} from '../src/lib/city-label';
import type {Identity} from '../src/lib/contracts';

test('Ukrainian city labels preserve the detected settlement',()=>{
  const label=(city:string,countryCode='UA')=>ukrainianCity({city,countryCode} as Identity);
  assert.equal(label('Stari Kodaky'),'Старі Кодаки');
  assert.equal(label('Kiev'),'Київ');
  assert.equal(label('Zhovti Vody'),'Жовті Води');
  assert.equal(label('Київ'),'Київ');
  assert.equal(label('Warsaw','PL'),'Варшава');
  assert.equal(label('Bristol','GB'),'Bristol');
  assert.equal(ukrainianCity(null),undefined);
});

test('Ukrainian region labels cover common database spellings',()=>{
  const label=(region:string,countryCode='UA')=>ukrainianRegion({region,countryCode} as Identity);
  assert.equal(label('Dnipropetrovsk'),'Дніпропетровська область');
  assert.equal(label('Kyiv City'),'м. Київ');
  assert.equal(label('Ivano-Frankivsk Oblast'),'Івано-Франківська область');
  assert.equal(label('Somewhere'),'Somewhere');
  assert.equal(label('Virginia','US'),'Virginia');
  assert.equal(ukrainianRegion(null),undefined);
});
