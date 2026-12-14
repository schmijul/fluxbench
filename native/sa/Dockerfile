# Supply a reviewed, digest-pinned Python 3 base when building on the integration host.
ARG PYTHON_BASE
FROM ${PYTHON_BASE}
COPY --chmod=0555 observer.py /opt/observer/control
ENTRYPOINT ["/opt/observer/control", "watch"]
