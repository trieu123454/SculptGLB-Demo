import React from 'react';
import { ErrorBoundary } from './ErrorBoundary';

export const Providers: React.FC<{ children: React.ReactNode }> = ({ children }) => {
  return <ErrorBoundary>{children}</ErrorBoundary>;
};
