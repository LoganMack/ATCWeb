// @vitest-environment happy-dom
/** Leaving My Profile's edit mode with unsaved changes, now that there is no Cancel button (BR8.1). */
import { beforeEach, expect, it } from 'vitest';
import { leaveEditing } from '../../src/scripts/profileEditing';

const $ = <E extends HTMLElement = HTMLElement>(selector: string) => document.querySelector<E>(selector)!;
const editing = () => $('form').dataset.editing;

beforeEach(() => {
  document.body.innerHTML = `<button data-profile-edit-toggle form="f"></button><button id="view">Splits</button>
    <form id="f" data-profile-form data-start-editing><textarea data-bio-input>Old</textarea>
    <dialog data-profile-discard-dialog><button type="button" data-profile-keep-editing></button>
    <button type="button" data-profile-discard></button></dialog></form>`;
  document.dispatchEvent(new Event('astro:page-load'));
  $('#view').focus();
});

it('leaves at once when nothing changed', () => {
  leaveEditing();
  expect(editing()).not.toBe('true');
});

it('asks first, and staying keeps the text and gives focus back to what was used', () => {
  $<HTMLTextAreaElement>('textarea').value = 'New';
  leaveEditing();
  expect($<HTMLDialogElement>('dialog').open).toBe(true);
  expect(editing()).toBe('true');
  $('[data-profile-keep-editing]').click();
  expect($<HTMLTextAreaElement>('textarea').value).toBe('New');
  expect(document.activeElement?.id).toBe('view');
});

it('gives focus to the header button when what was used is gone', () => {
  $<HTMLTextAreaElement>('textarea').value = 'New';
  leaveEditing();
  $('#view').remove();
  $<HTMLDialogElement>('dialog').close();
  expect(document.activeElement).toBe($('[data-profile-edit-toggle]'));
});

it('discards back to the saved text and leaves', () => {
  $<HTMLTextAreaElement>('textarea').value = 'New';
  leaveEditing();
  $('[data-profile-discard]').click();
  expect($<HTMLTextAreaElement>('textarea').value).toBe('Old');
  expect(editing()).not.toBe('true');
});
