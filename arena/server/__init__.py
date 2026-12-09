"""Yıldız Arena sunucu paketi (yalnız Python standart kütüphanesi).

Sözleşme: `arena/API.md`. `local_server.py` yalnız `handle_arena` ve `load_arena`'yı kullanır.
"""

from .adapter import handle_arena, load_arena

__all__ = ["handle_arena", "load_arena"]
