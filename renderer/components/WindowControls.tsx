import React from 'react';

interface WindowControlsProps {
    className?: string;
}

const WindowControls: React.FC<WindowControlsProps> = ({ className }) => {
    const minimize = () => {
        window.ipc.send('minimize-window', null);
    };

    const maximize = () => {
        window.ipc.send('maximize-window', null);
    };

    const close = () => {
        window.ipc.send('close-window', null);
    };

    return (
        <div className={`flex items-center gap-4 z-50 ${className} no-drag`}>
            <button
                onClick={minimize}
                className="text-gray-400 hover:text-white transition-colors duration-200 p-2 focus:outline-none"
                title="Réduire"
            >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <rect y="5" width="12" height="2" fill="currentColor" />
                </svg>
            </button>

            <button
                onClick={maximize}
                className="text-gray-400 hover:text-white transition-colors duration-200 p-2 focus:outline-none"
                title="Agrandir ou restaurer"
            >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <rect width="12" height="12" stroke="currentColor" strokeWidth="2" fill="none" />
                </svg>
            </button>

            <button
                onClick={close}
                className="text-gray-400 hover:text-red-500 transition-colors duration-200 p-2 focus:outline-none"
                title="Fermer"
            >
                <svg width="12" height="12" viewBox="0 0 12 12" fill="none" xmlns="http://www.w3.org/2000/svg">
                    <path d="M1 1L11 11M1 11L11 1" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
                </svg>
            </button>

            <style jsx>{`
        .no-drag {
          -webkit-app-region: no-drag;
        }
      `}</style>
        </div>
    );
};

export default WindowControls;
