// ALGOSAY_LOGO_V1 (real logo.png, same everywhere)
import React from 'react';

const AlgoSayLogo = ({ className = "w-12 h-12" }) => (
  <img src="/image/logo.png" alt="AlgoSay" className={className + " object-cover"} />
);

export default AlgoSayLogo;
