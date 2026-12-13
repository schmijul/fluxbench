// Keep the native input for keyboard access and file drops, with an English caption.
export function fileButton(input) {
  const button = document.createElement('span');
  const caption = document.createElement('span');
  button.className = 'file-button';
  caption.setAttribute('aria-hidden', 'true');
  input.replaceWith(button);
  button.append(caption, input);
  function update() {
    caption.textContent = input.files.length
      ? Array.from(input.files, (file) => file.name).join(', ')
      : input.multiple ? 'Choose files' : 'Choose file';
  }
  input.addEventListener('change', update);
  update();
}
