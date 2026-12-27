from setuptools import find_namespace_packages, setup

# src/ is the benchmark package itself. Preserve the public imports and CLI.
setup(
    packages=[
        "benchmark",
        *(
            f"benchmark.{name}"
            for name in find_namespace_packages("src", exclude=["*__pycache__*"])
        ),
    ]
)
