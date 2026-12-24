import React from 'react'
import type { AppProps } from 'next/app'

import '../styles/globals.css'
import '../styles/desktop.css'

function MyApp({ Component, pageProps }: AppProps) {
  return <Component {...pageProps} />
}

export default MyApp
