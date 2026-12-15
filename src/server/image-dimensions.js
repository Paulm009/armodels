function imageDimensions(buffer, mime) {
  if (mime === 'image/png' && buffer.length >= 33 &&
      buffer.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
      buffer.toString('ascii', 12, 16) === 'IHDR') {
    return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
  }
  if (mime === 'image/jpeg' && buffer[0] === 0xff && buffer[1] === 0xd8) {
    for (let i = 2; i + 8 < buffer.length;) {
      if (buffer[i++] !== 0xff) break
      while (buffer[i] === 0xff) i += 1
      const marker = buffer[i++]
      if (marker === 0xda || marker === 0xd9 || i + 7 >= buffer.length) break
      const length = buffer.readUInt16BE(i)
      if (length < 2 || i + length > buffer.length) break
      if (length >= 8 && [0xc0, 0xc1, 0xc2, 0xc3, 0xc5, 0xc6, 0xc7, 0xc9, 0xca, 0xcb, 0xcd, 0xce, 0xcf].includes(marker)) {
        return { width: buffer.readUInt16BE(i + 5), height: buffer.readUInt16BE(i + 3) }
      }
      i += length
    }
  }
  throw new Error('No se pudieron leer las dimensiones de la imagen.')
}

module.exports = { imageDimensions }
